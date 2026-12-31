const { withXcodeProject } = require("expo/config-plugins");

// Makes the development launcher's own clean-up work in this project.
//
// expo-dev-launcher's config plugin (applied by prebuild, as part of
// expo-dev-client) puts two local network entries into the app's
// Info.plist, which a development build needs to find Metro: its
// sentence under NSLocalNetworkUsageDescription and _expo._tcp under
// NSBonjourServices. It also adds a script phase, named below, that
// takes both back out of the built app in any build that is not a
// debug one.
//
// The script edits the built Info.plist, so it has to run after Xcode
// has written that file, and Xcode writes it only once everything the
// app embeds has been copied in. The launcher puts its phase before the
// first phase whose name starts "Embed". The phase that copies in the
// notification service extension (withNotificationService.js) is added
// later and is named "Copy Files", so left there the script runs
// before it, finds no Info.plist yet and does nothing, and a release
// build keeps both entries.
//
// So the phase is moved to sit after the last copy phase of the app's
// target, and is given the built Info.plist as its input, which has
// Xcode write the file first whatever else changes. Only the phase's
// place and input change; what it removes is still the launcher's to
// decide. Drop this once the launcher orders its phase itself.
//
// A mod added earlier runs later, so app.config.js applies this before
// withNotificationService: by the time it runs, the launcher's phase
// and the extension's copy phase are both in the project.
const PHASE = "[Expo Dev Launcher] Strip Local Network Keys for Release";
const BUILT_INFO_PLIST = '"$(TARGET_BUILD_DIR)/$(INFOPLIST_PATH)"';

module.exports = (config) =>
  withXcodeProject(config, (mod) => {
    const project = mod.modResults;
    const phases = project.getFirstTarget().firstTarget.buildPhases;
    const at = phases.findIndex((phase) => phase.comment === PHASE);
    if (at < 0) throw new Error(`withDevLauncherStripPhase: the app's target has no "${PHASE}" phase.`);

    const [strip] = phases.splice(at, 1);
    const copies = project.hash.project.objects.PBXCopyFilesBuildPhase ?? {};
    phases.splice(phases.findLastIndex((phase) => phase.value in copies) + 1, 0, strip);

    project.hash.project.objects.PBXShellScriptBuildPhase[strip.value].inputPaths = [BUILT_INFO_PLIST];
    return mod;
  });
