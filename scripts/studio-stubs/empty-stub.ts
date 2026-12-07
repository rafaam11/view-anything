// Stands in for packages the app's studio build leaves out (vite.studio.config.ts): the hwpctrl
// plugin and the Anthropic SDK. Both are only reached behind __RHWP_HWPCTRL__ / __RHWP_AI__, which
// the build defines as false, so nothing here is ever called.
export const hwpctrlStudioPlugin = undefined;
export default undefined;
