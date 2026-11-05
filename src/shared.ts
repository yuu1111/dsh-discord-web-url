/**
 * ホスト側とブラウザ側で共有する値
 */

/**
 * パッケージ名 Plugins ページはこの名前で bundle の設定面を探す
 */
export const PACKAGE_NAME = "dsh-discord-web-url";

/**
 * プロファイルのプラグイン行の id 設定の名前空間を兼ねる
 */
export const NAMESPACE = "discord-web-url";

/**
 * Webhook の URL を保存する既定の認証情報の参照名
 */
export const DEFAULT_WEBHOOK_REF = "DSH_DISCORD_WEBHOOK_URL";

/**
 * 認証情報の参照名として受け付ける形 dsh-credentials の文法に合わせる
 */
export const REF_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;

/**
 * 参照名を決める 未設定や文法外なら既定の名前へ落とす
 *
 * @param value - 設定に書かれた参照名
 * @returns 使う参照名
 */
export function webhookRefOf(value: unknown): string {
	return typeof value === "string" && REF_PATTERN.test(value)
		? value
		: DEFAULT_WEBHOOK_REF;
}
