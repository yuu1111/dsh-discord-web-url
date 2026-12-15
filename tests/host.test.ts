import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

/**
 * 生きた設定値の参照
 */
interface Live<T> {
	get(): T;
}

/**
 * 解決済みの設定
 */
interface ResolvedConfig {
	readonly url: Live<string | undefined>;
	readonly webhookRef: Live<string>;
}

const moduleUrl = new URL("../lib/index.js", import.meta.url).href;
const hostModule = await vi.importActual<{
	apply(ctx: unknown, config: ResolvedConfig): void;
	inject: string[];
	Config: ((value: unknown) => ResolvedConfig) & { toJSON(): unknown };
}>(moduleUrl);

/**
 * 受け取った投稿
 */
let received: { path: string; body: string }[] = [];

/**
 * 応答する状態コード
 */
let status = 204;

const server = createServer((request: IncomingMessage, response) => {
	let body = "";
	request.on("data", (chunk) => {
		body += chunk;
	});
	request.on("end", () => {
		received.push({ body, path: request.url ?? "" });
		response.writeHead(status);
		response.end();
	});
});
await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
const webhook = `http://127.0.0.1:${(server.address() as AddressInfo).port}/hook`;

/**
 * 値を差し替えられる生きた参照を作る
 *
 * @param initial - 最初に返す値
 * @returns 参照
 */
function live<T>(initial: T): Live<T> & { set(value: T): void } {
	let current = initial;
	return {
		get: () => current,
		set: (value) => {
			current = value;
		},
	};
}

/**
 * テスト1件分のホスト実行環境を作る
 *
 * @param options - 認証情報 環境変数 公開 URL Loader の有無
 * @returns プラグインへ渡すコンテキスト
 */
function createHost(options: {
	credentials?: Record<string, string> | undefined;
	env?: Record<string, string>;
	advertised?: string;
	loader?: Promise<unknown>;
	root?: object;
}) {
	const env = options.env ?? {};
	const credentials =
		"credentials" in options
			? options.credentials
			: { DSH_DISCORD_WEBHOOK_URL: webhook };
	return {
		[Symbol.for("cordis.root")]: options.root ?? {},
		launchEnvironment: {
			get: (name: string) => {
				const value = env[name];
				return value === undefined ? undefined : { value };
			},
		},
		connection: {
			authenticatedUrl: (url: string) => `${url}?token=TEST`,
		},
		get(name: string) {
			if (name === "credentials" && credentials !== undefined) {
				return {
					resolve: async (ref: string) => {
						const value = credentials[ref];
						return value === undefined ? undefined : { value };
					},
				};
			}
			if (name === "loader" && options.loader !== undefined) {
				const loader = options.loader;
				return { await: () => loader };
			}
			if (name === "webApp" && options.advertised !== undefined) {
				const advertised = options.advertised;
				return { getAdvertisedUrl: () => advertised };
			}
			return undefined;
		},
	};
}

/**
 * 非同期の投稿が届くまで待つ
 */
async function flush(): Promise<void> {
	await new Promise((resolve) => setTimeout(resolve, 100));
}

beforeEach(() => {
	received = [];
	status = 204;
});

afterEach(() => {
	vi.restoreAllMocks();
});

describe("設定スキーマ", () => {
	test("既定では DSH_DISCORD_WEBHOOK_URL を参照する", () => {
		expect(hostModule.Config({}).webhookRef.get()).toBe(
			"DSH_DISCORD_WEBHOOK_URL",
		);
	});

	test("参照名の文法に合わない名前を弾く", () => {
		expect(() => hostModule.Config({ webhookRef: "bad-name" })).toThrow();
	});

	test("設定面が読み直せる形へ直列化できる", () => {
		expect(hostModule.Config.toJSON()).toBeDefined();
	});

	test("Connection を待つ", () => {
		expect(hostModule.inject).toEqual(["connection"]);
	});
});

describe("apply", () => {
	test("設定した URL へトークンを付けて認証情報の Webhook へ投稿する", async () => {
		hostModule.apply(
			createHost({ loader: Promise.resolve() }),
			hostModule.Config({ url: "https://host.example:3080/" }),
		);
		await flush();

		expect(received).toHaveLength(1);
		expect(received[0]?.path).toBe("/hook");
		expect(JSON.parse(received[0]?.body ?? "")).toEqual({
			content: "dsh web: <https://host.example:3080/?token=TEST>",
		});
	});

	test("URL を省略すると Web GUI の公開 URL を使う", async () => {
		hostModule.apply(
			createHost({ advertised: "http://127.0.0.1:3080/" }),
			hostModule.Config({}),
		);
		await flush();

		expect(JSON.parse(received[0]?.body ?? "").content).toBe(
			"dsh web: <http://127.0.0.1:3080/?token=TEST>",
		);
	});

	test("設定面で書き換えた値を投稿時点で読む", async () => {
		const config = {
			url: live<string | undefined>("http://old/"),
			webhookRef: live("DSH_DISCORD_WEBHOOK_URL"),
		};
		let settle: () => void = () => undefined;
		const loader = new Promise<void>((resolve) => {
			settle = resolve;
		});
		hostModule.apply(createHost({ loader }), config);
		config.url.set("http://new/");
		settle();
		await flush();

		expect(JSON.parse(received[0]?.body ?? "").content).toBe(
			"dsh web: <http://new/?token=TEST>",
		);
	});

	test("Loader が落ち着くまで投稿しない", async () => {
		let settle: () => void = () => undefined;
		const loader = new Promise<void>((resolve) => {
			settle = resolve;
		});
		hostModule.apply(
			createHost({ advertised: "http://a/", loader }),
			hostModule.Config({}),
		);
		await flush();
		expect(received).toHaveLength(0);

		settle();
		await flush();
		expect(received).toHaveLength(1);
	});

	test("同じプロセスで組み直されても2度は投稿しない", async () => {
		const root = {};
		for (let i = 0; i < 2; i++) {
			hostModule.apply(
				createHost({ advertised: "http://a/", root }),
				hostModule.Config({}),
			);
			await flush();
		}

		expect(received).toHaveLength(1);
	});

	test("参照名を差し替えられる", async () => {
		hostModule.apply(
			createHost({
				advertised: "http://a/",
				credentials: { OTHER_HOOK: webhook },
			}),
			hostModule.Config({ webhookRef: "OTHER_HOOK" }),
		);
		await flush();

		expect(received).toHaveLength(1);
	});

	test("認証情報ストアが無い構成では起動環境から読む", async () => {
		hostModule.apply(
			createHost({
				advertised: "http://a/",
				credentials: undefined,
				env: { DSH_DISCORD_WEBHOOK_URL: webhook },
			}),
			hostModule.Config({}),
		);
		await flush();

		expect(received).toHaveLength(1);
	});

	test("Webhook が無ければ警告だけで投稿しない", async () => {
		const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
		hostModule.apply(
			createHost({ advertised: "http://a/", credentials: {} }),
			hostModule.Config({}),
		);
		await flush();

		expect(received).toHaveLength(0);
		expect(warn).toHaveBeenCalledWith(
			"dsh-discord-web-url: DSH_DISCORD_WEBHOOK_URL is not set; skipping",
		);
	});

	test("投稿に失敗しても例外を投げず警告する", async () => {
		status = 500;
		const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
		hostModule.apply(
			createHost({ advertised: "http://a/" }),
			hostModule.Config({}),
		);
		await flush();

		expect(warn).toHaveBeenCalledWith(
			"dsh-discord-web-url: could not post to Discord: webhook responded 500",
		);
	});
});
