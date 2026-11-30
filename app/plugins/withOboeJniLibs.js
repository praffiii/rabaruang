const { withAppBuildGradle } = require("@expo/config-plugins");

const MARKER = "// @generated withOboeJniLibs";

const GRADLE_SNIPPET = `
${MARKER}
// AGP 9 does not automatically package shared libraries from Prefab-only AARs
// (com.google.oboe:oboe ships liboboe.so only under prefab/, not jni/).
// Extract liboboe.so into jniLibs so libreact-native-audio-api.so can dlopen it at runtime.
def oboeJniLibsDir = file("\${project.buildDir}/generated/oboeJniLibs")

def extractOboeJniLibs = tasks.register("extractOboeJniLibs") {
    outputs.dir(oboeJniLibsDir)
    doLast {
        oboeJniLibsDir.deleteDir()
        def oboeCfg = configurations.detachedConfiguration(
            dependencies.create("com.google.oboe:oboe:1.9.3@aar")
        )
        oboeCfg.transitive = false
        def oboeAar = oboeCfg.singleFile
        if (oboeAar != null && oboeAar.exists()) {
            copy {
                from(zipTree(oboeAar)) {
                    include "prefab/modules/oboe/libs/android.*/liboboe.so"
                    eachFile { fcd ->
                        def parts = fcd.relativePath.segments
                        def abi = parts[4].replace("android.", "")
                        fcd.relativePath = new RelativePath(true, abi, "liboboe.so")
                    }
                    includeEmptyDirs = false
                }
                into oboeJniLibsDir
            }
        }
    }
}

android.sourceSets.main.jniLibs.srcDir(oboeJniLibsDir)

tasks.matching { it.name == "mergeDebugJniLibFolders" || it.name == "mergeReleaseJniLibFolders" }.configureEach {
    dependsOn(extractOboeJniLibs)
}
`;

/**
 * Ensures com.google.oboe:oboe's liboboe.so is extracted from its Prefab AAR
 * into jniLibs for react-native-audio-api under AGP 9+.
 */
module.exports = function withOboeJniLibs(config) {
  return withAppBuildGradle(config, (mod) => {
    if (!mod.modResults.contents.includes("extractOboeJniLibs")) {
      mod.modResults.contents = mod.modResults.contents + "\n" + GRADLE_SNIPPET.trimStart();
    }
    return mod;
  });
};
