/**
 * ホスト側の本体
 *
 * Loader の構成が落ち着いてから 起動トークン付きの Web GUI の URL を Discord の Webhook へ1度だけ投稿する
 * トークンは Connection が持つため URL は `connection.authenticatedUrl()` で組み立てる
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
 * Connection サービスの面
 */
interface Connection {
	/**
	 * 起動トークンを URL へ付ける
	 *
	 * @param baseUrl - トークンを付ける前の URL
	 * @returns トークン付きの URL
	 */
	authenticatedUrl(baseUrl: string): string;
}

/**
 * Loader サービスの面
 */
interface Loader {
	/**
	 * 構成が落ち着くまで待つ
	 *
	 * @returns 落ち着いたら解決する Promise
	 */
	await(): Promise<unknown>;
}

/**
 * Web GUI サービスの面
 */
interface WebApp {
	/**
	 * Web GUI が公開している URL を返す
	 *
	 * @returns 公開 URL
	 */
	getAdvertisedUrl(): string;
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
	 * Connection サービス
	 */
	readonly connection: Connection;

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
export const inject = ["connection"];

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
 * @param ctx - ホスト側 cordis コンテキスト
 * @param config - プラグインの設定
 * @returns トークンを付ける前の URL 決められなければ undefined
 */
function resolveBaseUrl(ctx: HostContext, config: Config): string | undefined {
	const url = config.url.get();
	if (url !== undefined && url !== "") {
		return url;
	}
	const webApp = ctx.get("webApp") as WebApp | undefined;
	return webApp?.getAdvertisedUrl();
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
	const announce = async (): Promise<void> => {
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
		const baseUrl = resolveBaseUrl(ctx, config);
		if (baseUrl === undefined) {
			console.warn(`${LOG_PREFIX} no Web GUI URL to post; set url`);
			return;
		}
		ANNOUNCED_ROOTS.add(root);
		await post(webhook, ctx.connection.authenticatedUrl(baseUrl));
	};
	const report = (error: unknown): void => {
		const reason = error instanceof Error ? error.message : String(error);
		console.warn(`${LOG_PREFIX} could not post to Discord: ${reason}`);
	};
	// 構成の途中で送ると起動に失敗したプロセスのトークンを流しうるため web-app の URL 表示と同じく落ち着くのを待つ
	const loader = ctx.get("loader") as Loader | undefined;
	const settled = loader === undefined ? Promise.resolve() : loader.await();
	settled.then(announce).catch(report);
}
