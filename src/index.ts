/**
 * ホスト側の本体
 *
 * Web GUI の起動時に Token Provider が作ったログイン URL を Discord の Webhook へ1度だけ投稿する
 * Webhook の URL は秘密値なので設定には参照名だけを置き 値は認証情報ストアから読む
 */

import z from "@deepseek-ai/schemastery";
import { DEFAULT_WEBHOOK_REF, REF_PATTERN, webhookRefOf } from "./shared";

/**
 * ログの接頭辞
 */
const LOG_PREFIX = "dsh-discord-web-url:";

/**
 * 投稿済みのプロセスの root
 *
 * patch の再読込でプラグインが組み直されても 同じプロセスからは2度送らない
 */
const ANNOUNCED_ROOTS = new WeakSet<object>();

/**
 * 生きた設定値の参照
 */
interface Live<T> {
	/**
	 * 現在の値を読む
	 *
	 * @returns 現在の値
	 */
	get(): T;
}

/**
 * ホスト側が読む設定 volatile のフィールドは生きた参照として渡る
 */
export interface Config {
	/**
	 * 投稿する Web GUI の URL 省略時は Web GUI が公開している URL を使う
	 */
	readonly url: Live<string | undefined>;

	/**
	 * Webhook の URL を保存する認証情報の参照名
	 */
	readonly webhookRef: Live<string>;
}

/**
 * 設定セクションのスキーマ
 *
 * どちらも `volatile()` にして Plugins ページの設定面から書き換えられるようにする
 */
export const Config = z.object({
	url: z
		.string()
		.role("link")
		.description("Web GUI URL to post; defaults to the advertised URL")
		.volatile(),
	webhookRef: z
		.string()
		.role("credential-ref")
		.pattern(REF_PATTERN)
		.default(DEFAULT_WEBHOOK_REF)
		.description("Credential reference holding the Discord webhook URL")
		.volatile(),
});

/**
 * 値を1つ返す認証情報や環境変数の項目
 */
interface ValueEntry {
	readonly value: string;
}

/**
 * 起動時の環境変数の控え 形は dsh-launch-environment に合わせる
 */
interface LaunchEnvironment {
	/**
	 * 変数を1つ読む
	 *
	 * @param name - 変数名
	 * @returns 値を持つ項目 無ければ undefined
	 */
	get(name: string): ValueEntry | undefined;
}

/**
 * 認証情報ストアの面 形は dsh-credentials に合わせる
 */
interface Credentials {
	/**
	 * 参照名から値を読む
	 *
	 * @param ref - 参照名
	 * @returns 値を持つ項目 無ければ undefined
	 */
	resolve(ref: string): Promise<ValueEntry | undefined>;
}

/**
 * Web GUI の入口 URL
 */
interface WebEntryUrl {
	readonly label: string;
	readonly url: string;
}

/**
 * このプラグインが使うホスト側 cordis コンテキスト
 */
export interface HostContext {
	/**
	 * プロセスの root コンテキスト
	 */
	readonly root: object;
	readonly [key: symbol]: object | undefined;

	/**
	 * 起動時の環境変数の控え DSH の CLI 以外から組んだ構成では無い
	 */
	readonly launchEnvironment?: LaunchEnvironment | undefined;

	/**
	 * Web GUI の入口 URL の収集を購読する
	 *
	 * @param event - 入口 URL の収集イベント
	 * @param listener - 入口 URL のリスナー
	 */
	on(
		event: "webserver/entry-url",
		listener: (baseUrl: string, entries: readonly WebEntryUrl[]) => void,
	): void;

	/**
	 * 任意のサービスを名前で読む
	 *
	 * @param name - サービス名
	 * @returns サービス 無ければ undefined
	 */
	get(name: string): unknown;
}

/**
 * 依存するサービス
 */
export const inject = ["webServer"];

/**
 * 空でない値だけを残す
 *
 * @param entry - 読んだ項目
 * @returns 空でない値 無ければ undefined
 */
function nonEmpty(entry: ValueEntry | undefined): string | undefined {
	return entry === undefined || entry.value === "" ? undefined : entry.value;
}

/**
 * Webhook の URL を読む 認証情報ストアを優先し 無ければ起動環境を見る
 *
 * @param ctx - ホスト側 cordis コンテキスト
 * @param ref - 認証情報の参照名
 * @returns Webhook の URL 未設定なら undefined
 */
async function readWebhook(
	ctx: HostContext,
	ref: string,
): Promise<string | undefined> {
	const credentials = ctx.get("credentials") as Credentials | undefined;
	if (credentials !== undefined) {
		return nonEmpty(await credentials.resolve(ref));
	}
	return nonEmpty(ctx.launchEnvironment?.get(ref)) ?? process.env[ref];
}

/**
 * 投稿する URL を決める
 *
 * @param entries - Web GUI 起動時に収集された入口 URL
 * @param override - 設定された Web GUI の URL
 * @returns トークン付きの URL 決められなければ undefined
 */
function resolveEntryUrl(
	entries: readonly WebEntryUrl[],
	override: string | undefined,
): string | undefined {
	const entry = entries.find(({ label }) => label === "dsh web");
	if (entry === undefined) {
		return undefined;
	}
	const token = new URL(entry.url).searchParams.get("token");
	if (!token) {
		return undefined;
	}
	if (!override) {
		return entry.url;
	}
	const url = URL.parse(override);
	if (url?.protocol !== "http:" && url?.protocol !== "https:") {
		throw new Error("configured Web GUI URL must use HTTP or HTTPS");
	}
	url.searchParams.set("token", token);
	return url.href;
}

/**
 * Discord の Webhook へ投稿する
 *
 * @param webhook - Webhook の URL
 * @param url - 投稿するトークン付きの URL
 */
async function post(webhook: string, url: string): Promise<void> {
	const response = await fetch(webhook, {
		method: "POST",
		headers: { "content-type": "application/json" },
		// 埋め込みのプレビューを出すと Discord 側がトークン付きの URL を取得しにいくため 山括弧で抑止する
		body: JSON.stringify({ content: `dsh web: <${url}>` }),
	});
	if (!response.ok) {
		throw new Error(`webhook responded ${response.status}`);
	}
}

/**
 * 起動完了後に Web GUI の URL を Discord へ投稿する
 *
 * @param ctx - ホスト側 cordis コンテキスト
 * @param config - プラグインの設定
 */
export function apply(ctx: HostContext, config: Config): void {
	const announce = async (entries: readonly WebEntryUrl[]): Promise<void> => {
		const root = ctx[Symbol.for("cordis.root")] ?? ctx.root;
		if (ANNOUNCED_ROOTS.has(root)) {
			return;
		}
		const ref = webhookRefOf(config.webhookRef.get());
		const webhook = await readWebhook(ctx, ref);
		if (webhook === undefined) {
			console.warn(`${LOG_PREFIX} ${ref} is not set; skipping`);
			return;
		}
		const url = resolveEntryUrl(entries, config.url.get());
		if (url === undefined) {
			console.warn(
				`${LOG_PREFIX} no token-bearing Web GUI URL to post; skipping`,
			);
			return;
		}
		if (ANNOUNCED_ROOTS.has(root)) {
			return;
		}
		ANNOUNCED_ROOTS.add(root);
		await post(webhook, url);
	};
	const report = (error: unknown): void => {
		const reason = error instanceof Error ? error.message : String(error);
		console.warn(`${LOG_PREFIX} could not post to Discord: ${reason}`);
	};
	ctx.on("webserver/entry-url", (_baseUrl, entries) => {
		// 同期的に読むと後続の Token Provider が追加する入口を取りこぼす
		queueMicrotask(() => {
			void announce(entries).catch(report);
		});
	});
}
