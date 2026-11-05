import { application } from "@yuu1111/knip-config/application";

export default {
	...application,
	entry: ["src/index.ts", "src/client.tsx"],
	// JSX の自動ランタイムは型検査だけが react を解決し import 文に現れないため Knip からは未使用に見える
	ignoreDependencies: ["react", "@types/react"],
};
