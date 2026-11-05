import { readFile } from "node:fs/promises";
import { runInThisContext } from "node:vm";
import { afterAll, describe, expect, test, vi } from "vitest";
import manifest from "../package.json";

/**
 * バンドルが公開するプラグイン面
 */
interface PluginFace {
	apply(ctx: unknown): void;
	readonly inject: readonly string[];
}

/**
 * バンドルが `window.__ModuleLoader__.load` へ渡す登録内容
 */
interface Registration {
	readonly id: string;
	readonly factory: (require: (specifier: string) => unknown) => PluginFace;
}

/**
 * 面の操作
 */
interface CardFace {
	readonly hooks: { readonly card: { getSnapshot(): Record<string, unknown> } };
	edit(field: string, text: string): void;
	save(): void;
}

const registrations: Registration[] = [];

vi.stubGlobal("window", {
	__ModuleLoader__: {
		load: (registration: Registration) => {
			registrations.push(registration);
		},
	},
});

afterAll(() => {
	vi.unstubAllGlobals();
});

const clientBundleUrl = new URL("../lib/client.js", import.meta.url);

// Vitest のモジュール変換を通すとブラウザ用ローダーの生成物を検証できない
runInThisContext(await readFile(clientBundleUrl, "utf8"), {
	filename: clientBundleUrl.pathname,
});

/**
 * 下書きと保存の呼び出しを記録する SettingsFormModel の代替
 */
class FakeFormModel {
	static last: FakeFormModel | undefined;
	readonly drafts = new Map<string, string>();
	saved = 0;

	constructor(
		readonly scope: unknown,
		readonly specs: { field: string }[],
		readonly secrets: {
			field: string;
			write(text: string): Promise<boolean>;
		}[],
	) {
		FakeFormModel.last = this;
	}

	shell() {
		return {
			available: true,
			dirty: false,
			failed: false,
			invalid: false,
			saving: false,
			writable: true,
		};
	}

	field(name: string) {
		return {
			invalid: false,
			overridden: false,
			text: this.drafts.get(name) ?? "",
		};
	}

	bind() {
		return { subscribe: () => () => undefined };
	}

	actions() {
		return {
			discard: () => this.drafts.clear(),
			edit: (field: string, text: string) => this.drafts.set(field, text),
			resetField: (field: string) => this.drafts.delete(field),
			save: () => undefined,
		};
	}

	async save() {
		this.saved += 1;
		for (const secret of this.secrets) {
			const text = this.drafts.get(secret.field);
			if (text !== undefined && text !== "") {
				await secret.write(text);
			}
		}
	}

	dispose() {
		return undefined;
	}
}

/**
 * 値を差し替えられるスナップショットストアの代替
 *
 * @param init - 最初の値
 * @returns ストア
 */
function createSnapshotStore<T>(init: T) {
	let current = init;
	return {
		getSnapshot: () => current,
		set: (next: T) => {
			current = next;
		},
	};
}

/**
 * バンドルへ渡す最小の require
 */
function requireStub(specifier: string): unknown {
	switch (specifier) {
		case "react/jsx-runtime":
			return {
				Fragment: "Fragment",
				jsx: (type: unknown, props: unknown) => ({ props, type }),
				jsxs: (type: unknown, props: unknown) => ({ props, type }),
			};
		case "@deepseek-ai/dsh-client-store":
			return { createSnapshotStore };
		case "@deepseek-ai/dsh-client-ui-primitives":
			return {
				SettingsForm: "SettingsForm",
				SettingsFormModel: FakeFormModel,
				SettingsSecretField: "SettingsSecretField",
				SettingsValueField: "SettingsValueField",
				settingsTextField: (field: string) => ({ field }),
			};
		default:
			throw new Error(`スタブしていないモジュール: ${specifier}`);
	}
}

/**
 * テスト1件分のクライアント実行環境を作る
 *
 * @param section - Host が配る設定セクション
 * @returns 実行環境と記録
 */
function createClient(section: Record<string, unknown>) {
	const registered: { options: Record<string, unknown>; component: unknown }[] =
		[];
	const written: [string, string][] = [];
	const described: string[][] = [];
	const ctx = {
		configForms: {
			get: (namespace: string) => {
				expect(namespace).toBe("discord-web-url");
				return {
					getSnapshot: () => ({ value: section }),
					subscribe: () => () => undefined,
				};
			},
			whileServed: (namespaces: string[], register: () => () => void) => {
				expect(namespaces).toEqual(["discord-web-url"]);
				return register();
			},
		},
		effect: (callback: () => unknown) => {
			callback();
		},
		locale: { register: () => () => undefined },
		remote: {
			$on: () => () => undefined,
			credentials: {
				describe: async (refs: string[]) => {
					described.push(refs);
					return {
						ok: true,
						value: {
							[refs[0] ?? ""]: {
								configured: written.length > 0,
								writable: true,
							},
						},
					};
				},
				set: async (ref: string, value: string) => {
					written.push([ref, value]);
					return { ok: true, value: undefined };
				},
			},
		},
		slots: {
			inject: (_name: string, callback: () => () => void) => callback(),
			register: (options: Record<string, unknown>, component: unknown) => {
				registered.push({ component, options });
				return () => undefined;
			},
		},
	};
	return { ctx, described, registered, written };
}

/**
 * 登録された面の操作を取り出す
 *
 * @param client - テスト1件分の実行環境
 * @returns 面の操作
 */
function cardOf(client: ReturnType<typeof createClient>): CardFace {
	const entry = client.registered[0];
	if (entry === undefined) {
		throw new Error("面が登録されていない");
	}
	return (entry.options.inject as () => CardFace)();
}

/**
 * 非同期の書き込みが落ち着くまで待つ
 */
async function flush(): Promise<void> {
	await new Promise((resolve) => setTimeout(resolve, 0));
}

const [registration] = registrations;
if (registration === undefined) {
	throw new Error("バンドルがモジュールを登録していない");
}
const face = registration.factory(requireStub);

describe("バンドル", () => {
	test("パッケージ名でローダーへ登録する", () => {
		expect(registration.id).toBe(manifest.name);
	});

	test("認証情報の Remote を待つ", () => {
		expect(face.inject).toContain("remote.credentials");
		expect(face.inject).toContain("configForms");
	});
});

describe("apply", () => {
	test("この bundle の設定面として登録する", () => {
		const client = createClient({});
		face.apply(client.ctx);

		expect(client.registered).toHaveLength(1);
		expect(client.registered[0]?.options.name).toBe("plugins.bundle.config");
		expect(client.registered[0]?.options.key).toBe("dsh-discord-web-url");
	});

	test("URL は設定セクションへ Webhook は認証情報として扱う", () => {
		const client = createClient({});
		face.apply(client.ctx);

		expect(FakeFormModel.last?.specs.map((spec) => spec.field)).toEqual([
			"url",
		]);
		expect(FakeFormModel.last?.secrets.map((spec) => spec.field)).toEqual([
			"webhook",
		]);
	});

	test("保存すると Webhook を設定の参照名へ書き 状態を読み直す", async () => {
		const client = createClient({ webhookRef: "MY_HOOK" });
		face.apply(client.ctx);
		const card = cardOf(client);
		card.edit("webhook", "https://discord.example/hook");
		card.save();
		await flush();

		expect(client.written).toEqual([
			["MY_HOOK", "https://discord.example/hook"],
		]);
		expect(client.described.at(-1)).toEqual(["MY_HOOK"]);
		expect(card.hooks.card.getSnapshot().webhookConfigured).toBe(true);
	});

	test("参照名が無ければ既定の名前へ書く", async () => {
		const client = createClient({});
		face.apply(client.ctx);
		const card = cardOf(client);
		card.edit("webhook", "https://discord.example/hook");
		card.save();
		await flush();

		expect(client.written[0]?.[0]).toBe("DSH_DISCORD_WEBHOOK_URL");
	});
});
