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
 * @param options - 認証情報 環境変数 公開 URL 起動トークンの有無
 * @returns プラグインへ渡すコンテキスト
 */
function createHost(options: {
	credentials?: Record<string, string> | undefined;
	env?: Record<string, string>;
	advertised?: string;
	token?: boolean;
	root?: object;
}) {
	const env = options.env ?? {};
	const credentials =
		"credentials" in options
			? options.credentials
			: { DSH_DISCORD_WEBHOOK_URL: webhook };

	type Entry = { label: string; url: string; open: boolean };

	let onEntryUrl: ((base: string, entries: Entry[]) => void) | undefined;
	return {
		[Symbol.for("cordis.root")]: options.root ?? {},
		launchEnvironment: {
			get: (name: string) => {
				const value = env[name];
				return value === undefined ? undefined : { value };
			},
		},
		connection: {},
		on(_event: "webserver/entry-url", listener: typeof onEntryUrl) {
			onEntryUrl = listener;
		},
		ready() {
			const base = options.advertised ?? "http://127.0.0.1:3080/";
			const entries: Entry[] = [{ label: "Other", url: base, open: true }];
			onEntryUrl?.(base, entries);
			if (options.token !== false) {
				entries.push({
					label: "dsh web",
					url: `${base}?token=TEST`,
					open: true,
				});
			}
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
			if (name === "webApp") {
				return { getAdvertisedUrl: () => "http://127.0.0.1:3080/" };
			}
			return undefined;
		},
	};
}

function start(
	options: Parameters<typeof createHost>[0],
	config: ResolvedConfig,
) {
	const ctx = createHost(options);
	hostModule.apply(ctx, config);
	ctx.ready();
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
});

describe("apply", () => {
	test("設定した URL へトークンを付けて認証情報の Webhook へ投稿する", async () => {
		start(
			{},
			hostModule.Config({ url: "https://host.example:3080/app/?view=chat" }),
		);
		await flush();

		expect(received).toHaveLength(1);
		expect(received[0]?.path).toBe("/hook");
		expect(JSON.parse(received[0]?.body ?? "")).toEqual({
			content: "dsh web: <https://host.example:3080/app/?view=chat&token=TEST>",
		});
	});

	test("URL を省略すると Web GUI の公開 URL を使う", async () => {
		start(
			{ advertised: "http://advertised.example:3080/" },
			hostModule.Config({}),
		);
		await flush();

		expect(JSON.parse(received[0]?.body ?? "").content).toBe(
			"dsh web: <http://advertised.example:3080/?token=TEST>",
		);
	});

	test("設定面で書き換えた値を投稿時点で読む", async () => {
		const config = {
			url: live<string | undefined>("http://old/"),
			webhookRef: live("DSH_DISCORD_WEBHOOK_URL"),
		};
		const ctx = createHost({});
		hostModule.apply(ctx, config);
		config.url.set("http://new/");
		ctx.ready();
		await flush();

		expect(JSON.parse(received[0]?.body ?? "").content).toBe(
			"dsh web: <http://new/?token=TEST>",
		);
	});

	test("Web GUI の起動通知までは投稿しない", async () => {
		const ctx = createHost({});
		hostModule.apply(ctx, hostModule.Config({}));
		await flush();
		expect(received).toHaveLength(0);

		ctx.ready();
		await flush();
		expect(received).toHaveLength(1);
	});

	test("同じプロセスで組み直されても2度は投稿しない", async () => {
		const root = {};
		for (let i = 0; i < 2; i++) {
			start({ root }, hostModule.Config({}));
			await flush();
		}

		expect(received).toHaveLength(1);
	});

	test("参照名を差し替えられる", async () => {
		start(
			{
				credentials: { OTHER_HOOK: webhook },
			},
			hostModule.Config({ webhookRef: "OTHER_HOOK" }),
		);
		await flush();

		expect(received).toHaveLength(1);
	});

	test("認証情報ストアが無い構成では起動環境から読む", async () => {
		start(
			{
				credentials: undefined,
				env: { DSH_DISCORD_WEBHOOK_URL: webhook },
			},
			hostModule.Config({}),
		);
		await flush();

		expect(received).toHaveLength(1);
	});

	test("Webhook が無ければ警告だけで投稿しない", async () => {
		const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
		start({ credentials: {} }, hostModule.Config({}));
		await flush();

		expect(received).toHaveLength(0);
		expect(warn).toHaveBeenCalledWith(
			"dsh-discord-web-url: DSH_DISCORD_WEBHOOK_URL is not set; skipping",
		);
	});

	test("投稿に失敗しても例外を投げず警告する", async () => {
		status = 500;
		const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
		start({}, hostModule.Config({}));
		await flush();

		expect(warn).toHaveBeenCalledWith(
			"dsh-discord-web-url: could not post to Discord: webhook responded 500",
		);
	});

	test("Token Provider の入口が無ければ別の入口を投稿しない", async () => {
		const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
		start({ token: false }, hostModule.Config({}));
		await flush();

		expect(received).toHaveLength(0);
		expect(warn).toHaveBeenCalledWith(
			"dsh-discord-web-url: no token-bearing Web GUI URL to post; skipping",
		);
	});
});
