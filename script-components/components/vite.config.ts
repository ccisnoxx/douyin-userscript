import { defineConfig } from "vite";
import { ViteUtils } from "./../../vite.utils";
import { GenerateUserConfig } from "./vite.config.base";

const Utils = new ViteUtils(__dirname);
const pkg = Utils.getPackageJSON();

const userConfig = await GenerateUserConfig({
  __dirname: __dirname,
  monkeyOption: {
    userscript: {
      name: "",
      // GM_xmlhttpRequest允许访问的域
      connect: [""],
      // 脚本描述
      description: "",
      // 脚本图标
      icon: "",
      // 脚本运行域
      match: [""],
      // 引用库
      require: [],
      // 资源引用
      resource: {
        // ViewerCSS: `https://fastly.jsdelivr.net/npm/viewerjs@${pkg.dependencies["viewerjs"]}/dist/viewer.min.css`,
      },
    },
  },
});

export default defineConfig(userConfig);
