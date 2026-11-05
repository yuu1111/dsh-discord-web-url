/**
 * ブラウザ側の本体
 *
 * Plugins ページのこの bundle の設定面へ 投稿する URL と Webhook の URL の2つを出す
 * URL はプラグイン行の設定へ保存し Webhook は秘密値なので認証情報ストアへ書く
 * 保存は組み込みの設定ページと同じく下書きを溜めて保存ボタンで一度に書く
 */

import { createSnapshotStore } from "@deepseek-ai/dsh-client-store";
import {
	type SettingsFieldState,
	SettingsForm,
	SettingsFormModel,
	type SettingsFormScope,
	type SettingsFormShell,
	SettingsSecretField,
	SettingsValueField,
	settingsTextField,
} from "@deepseek-ai/dsh-client-ui-primitives";
import { NAMESPACE, PACKAGE_NAME, webhookRefOf } from "./shared";

/**
 * この面の文言を持つ辞書 namespace
 */
const LOCALE_NAMESPACE = "discord-web-url";

/**
 * 認証情報の書き込み口を指す下書きのフィールド名
 */
const WEBHOOK_FIELD = "webhook";

/**
 * 面の文言 英語が基準で日本語と中国語を添える
 */
const DICTIONARIES: Record<string, Record<string, string>> = {
	en: {
		url: "Web GUI URL",
		urlHint:
			"URL to post when dsh web starts, such as https://host.tailnet.ts.net:3080/. The launch token is appended. Leave blank to post the advertised URL.",
		webhook: "Discord webhook URL",
		webhookHint:
			"Stored outside the settings file. Leave blank to keep the current webhook.",
		webhookSet: "A webhook is configured.",
		webhookUnset: "No webhook is configured; nothing is posted.",
		overridden: "Overridden",
		reset: "Reset to default",
		invalid: "Enter a URL, or leave blank to use the default.",
		readOnly: "This deployment stores settings read-only.",
		unavailable:
			"This plugin is not loaded, so it cannot be configured right now.",
		save: "Save",
		saving: "Saving…",
		saveFailed:
			"The deployment did not accept these values; they were left for you to correct.",
	},
	zh: {
		url: "Web GUI 地址",
		urlHint:
			"dsh web 启动时发送的地址，例如 https://host.tailnet.ts.net:3080/，会追加启动令牌。留空则发送对外公布的地址。",
		webhook: "Discord Webhook 地址",
		webhookHint: "不写入设置文件。留空表示保持当前 Webhook。",
		webhookSet: "已配置 Webhook。",
		webhookUnset: "未配置 Webhook，不会发送。",
		overridden: "已覆盖",
		reset: "恢复默认",
		invalid: "请填写地址；留空表示使用默认值。",
		readOnly: "本部署的设置为只读。",
		unavailable: "该插件当前未加载，暂时无法配置。",
		save: "保存",
		saving: "保存中…",
		saveFailed: "本部署没有接受这些值，已保留供你修改。",
	},
};

/**
 * 日本語の文言 日本語ロケールが無い場合は英語へ落ちる
 */
const JAPANESE: Record<string, string> = {
	url: "Web GUI の URL",
	urlHint:
		"dsh web の起動時に投稿する URL 例 https://host.tailnet.ts.net:3080/ 起動トークンを付けて送る 空欄なら公開 URL を送る",
	webhook: "Discord Webhook の URL",
	webhookHint: "設定ファイルには書かない 空欄なら今の Webhook を保つ",
	webhookSet: "Webhook は設定済み",
	webhookUnset: "Webhook が未設定のため投稿しない",
	overridden: "変更あり",
	reset: "既定に戻す",
	invalid: "URL を入力するか 空欄で既定値を使う",
	readOnly: "この環境の設定は読み取り専用",
	unavailable: "このプラグインが読み込まれていないため 今は設定できない",
	save: "保存",
	saving: "保存中…",
	saveFailed: "値が受け付けられなかったため 直せるよう残してある",
};

/**
 * 認証情報の状態 値そのものは返らない
 */
interface CredentialView {
	readonly configured: boolean;
	readonly writable: boolean;
}

/**
 * 呼び出し結果 失敗時も例外にせず返す
 */
type RemoteResult<T> =
	| { readonly ok: true; readonly value: T }
	| { readonly ok: false; readonly error: unknown };

/**
 * 認証情報の Remote namespace
 */
interface CredentialsRemote {
	/**
	 * 参照名の状態を読む
	 *
	 * @param refs - 参照名
	 * @returns 参照名ごとの状態
	 */
	describe(
		refs: string[],
	): Promise<RemoteResult<Record<string, CredentialView>>>;

	/**
	 * 参照名へ値を書く
	 *
	 * @param ref - 参照名
	 * @param value - 書く値
	 * @returns 書き込みの結果
	 */
	set(ref: string, value: string): Promise<RemoteResult<void>>;
}

/**
 * Remote サービス
 */
interface RemoteService {
	readonly credentials: CredentialsRemote;

	/**
	 * Host からの通知を購読する
	 *
	 * @param event - イベント名
	 * @param listener - 購読する関数
	 * @returns 購読を解く関数
	 */
	$on(event: string, listener: (ref: string) => void): () => void;
}

/**
 * 設定 namespace を読むサービス
 */
interface ConfigFormsService {
	/**
	 * 1つのプラグイン行の設定を読む
	 *
	 * @param namespace - 読むプラグイン行の id
	 * @returns その行の設定
	 */
	get(namespace: string): SettingsFormScope<PluginSettings>;

	/**
	 * Host がその namespace を配っている間だけ登録を保つ
	 *
	 * @param namespaces - 追う namespace
	 * @param register - 登録する関数 解除する関数を返す
	 * @returns 監視を止める関数
	 */
	whileServed(
		namespaces: readonly string[],
		register: () => () => void,
	): () => void;
}

/**
 * 面が読む設定セクション
 */
interface PluginSettings {
	readonly url?: string;
	readonly webhookRef?: string;
}

/**
 * 面が描く状態
 */
export interface CardState extends SettingsFormShell {
	readonly url: SettingsFieldState;
	readonly webhook: SettingsFieldState;
	readonly webhookConfigured: boolean;
	readonly webhookWritable: boolean;
}

/**
 * 面のコンポーネントへ渡る値
 */
interface CardProps {
	readonly view: "summary" | "page";
	readonly t: (key: string) => string;
	readonly useCard: <S>(select: (state: CardState) => S) => S;
	readonly edit: (field: string, text: string) => void;
	readonly resetField: (field: string) => void;
	readonly save: () => void;
	readonly discard: () => void;
}

/**
 * 面を登録するサービス
 */
interface SlotsService {
	inject(name: string, callback: () => () => void): () => void;
	register(options: Record<string, unknown>, component: unknown): () => void;
}

/**
 * 面の文言を配るサービス
 */
interface LocaleService {
	register(
		namespace: string,
		dictionaries: Record<string, Record<string, string>>,
	): () => void;
	register(
		namespace: string,
		locale: string,
		dictionary: Record<string, string>,
	): () => void;
}

/**
 * このプラグインが使うクライアント側 cordis コンテキスト
 */
interface ClientContext {
	readonly slots: SlotsService;
	readonly locale: LocaleService;
	readonly remote: RemoteService;
	readonly configForms: ConfigFormsService;

	/**
	 * プラグインの寿命に紐づけて副作用を登録する
	 *
	 * @param callback - 登録する副作用 返した関数は破棄時に呼ばれる
	 * @param label - 診断用の名前
	 */
	effect(callback: () => (() => void) | undefined, label: string): void;
}

/**
 * 設定セクションと認証情報ストアを1枚の面へつなぐ
 *
 * @param ctx - クライアント側 cordis コンテキスト
 * @returns 面の状態と操作 破棄する関数
 */
export function createCard(ctx: ClientContext) {
	const scope = ctx.configForms.get(NAMESPACE);
	let credential = { ref: "", configured: false, writable: true };
	const ref = () => webhookRefOf(scope.getSnapshot().value?.webhookRef);
	const form = new SettingsFormModel(
		scope,
		[settingsTextField("url")],
		[
			{
				field: WEBHOOK_FIELD,
				write: async (text) => {
					const result = await ctx.remote.credentials.set(ref(), text);
					await readCredential();
					return result.ok && credential.configured;
				},
			},
		],
	);
	const project = (): CardState => ({
		...form.shell(),
		url: form.field("url"),
		webhook: form.field(WEBHOOK_FIELD),
		webhookConfigured: credential.configured,
		webhookWritable: credential.writable,
	});
	const store = createSnapshotStore(project());

	// 返答が届くまでに参照名が変わりうるため 問い合わせた参照名がまだ有効な場合だけ反映する
	async function readCredential(): Promise<void> {
		const current = ref();
		const response = await ctx.remote.credentials.describe([current]);
		if (!response.ok || current !== ref()) {
			return;
		}
		const view = response.value[current];
		credential = {
			ref: current,
			configured: view?.configured ?? false,
			writable: view?.writable ?? true,
		};
		store.set(project());
	}

	const disposers = [
		form.bind(() => form.shell()).subscribe(() => store.set(project())),
		scope.subscribe(() => {
			if (ref() !== credential.ref) {
				void readCredential();
			}
		}),
		ctx.remote.$on("credentials/reference-updated", (changed) => {
			if (changed === credential.ref) {
				void readCredential();
			}
		}),
	];
	void readCredential();
	const actions = form.actions();
	return {
		face: {
			hooks: { card: store },
			edit: actions.edit,
			resetField: actions.resetField,
			save: () => {
				void form.save();
			},
			discard: actions.discard,
		},
		dispose: () => {
			for (const dispose of disposers) {
				dispose();
			}
			form.dispose();
		},
	};
}

/**
 * Plugins ページの設定面を描く
 *
 * @param props - 求められた表示 文言 状態と操作
 * @returns 一行の説明 または設定フォーム
 */
function DiscordCard(props: CardProps) {
	const { t } = props;
	const state = props.useCard((snapshot) => snapshot);
	if (props.view === "summary") {
		return t("webhook");
	}
	const disabled = !state.writable || state.saving;
	return (
		<SettingsForm
			labels={{
				unavailable: t("unavailable"),
				readOnly: t("readOnly"),
				saveFailed: t("saveFailed"),
				save: t("save"),
				saving: t("saving"),
			}}
			state={state}
			onSave={props.save}
			onDiscard={props.discard}
		>
			<SettingsSecretField
				id="plugin-config-discord-web-url-webhook"
				label={t("webhook")}
				hint={t("webhookHint")}
				disabled={!state.webhookWritable}
				text={state.webhook.text}
				configured={state.webhookConfigured}
				stateLabel={
					state.webhookConfigured ? t("webhookSet") : t("webhookUnset")
				}
				onEdit={(text) => {
					props.edit(WEBHOOK_FIELD, text);
				}}
			/>
			<SettingsValueField
				id="plugin-config-discord-web-url-url"
				label={t("url")}
				hint={t("urlHint")}
				overriddenLabel={t("overridden")}
				resetLabel={t("reset")}
				invalidLabel={t("invalid")}
				placeholder="https://host.tailnet.ts.net:3080/"
				disabled={disabled}
				{...state.url}
				onEdit={(text) => {
					props.edit("url", text);
				}}
				onReset={() => {
					props.resetField("url");
				}}
			/>
		</SettingsForm>
	);
}

/**
 * このプラグインが使うサービス
 *
 * 認証情報は設定セクションに乗らないため `remote.credentials` を別に待つ
 */
export const inject = [
	"slots",
	"locale",
	"remote",
	"remote.credentials",
	"configForms",
];

/**
 * Plugins ページのこの bundle の頁へ設定面を出す
 *
 * @param ctx - クライアント側 cordis コンテキスト
 */
export function apply(ctx: ClientContext): void {
	ctx.effect(() => {
		const disposers = [
			ctx.locale.register(LOCALE_NAMESPACE, DICTIONARIES),
			ctx.locale.register(LOCALE_NAMESPACE, "ja", JAPANESE),
		];
		return () => {
			for (const dispose of disposers) {
				dispose();
			}
		};
	}, "dsh-discord-web-url: dictionaries");
	const card = createCard(ctx);
	ctx.effect(() => card.dispose, "dsh-discord-web-url: form subscription");
	ctx.effect(
		() =>
			ctx.configForms.whileServed([NAMESPACE], () =>
				ctx.slots.inject("plugins.bundle.config", () =>
					ctx.slots.register(
						{
							name: "plugins.bundle.config",
							key: PACKAGE_NAME,
							locale: LOCALE_NAMESPACE,
							inject: () => card.face,
						},
						DiscordCard,
					),
				),
			),
		"dsh-discord-web-url: page",
	);
}
