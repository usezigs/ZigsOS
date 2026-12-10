import java.util.Properties

plugins {
    id("com.android.application") version "8.13.2"
    id("org.jetbrains.kotlin.android") version "2.2.21"
    id("org.jetbrains.kotlin.plugin.compose") version "2.2.21"
}

val websiteBrowserPackage = providers.gradleProperty("zigsWebsiteBrowserPackage").orNull.orEmpty()
val websiteBrowserCertificate = providers.gradleProperty("zigsWebsiteBrowserCertificateSha256").orNull.orEmpty()
val websiteConnectionEnabled = websiteBrowserPackage.isNotEmpty() || websiteBrowserCertificate.isNotEmpty()
if (websiteConnectionEnabled) {
    require(websiteBrowserPackage.matches(Regex("[a-zA-Z][a-zA-Z0-9_]*(\\.[a-zA-Z][a-zA-Z0-9_]*)+")) &&
        websiteBrowserCertificate.matches(Regex("[a-fA-F0-9]{64}"))) {
        "Set both the website browser package and its SHA-256 signing certificate digest."
    }
}

val releaseSigningFile = rootProject.file("keystore.properties")
val releaseSigningProperties = Properties().apply {
    if (releaseSigningFile.isFile) releaseSigningFile.inputStream().use { load(it) }
}
fun releaseSigning(env: String, key: String): String? =
    providers.environmentVariable(env).orNull?.takeIf { it.isNotBlank() }
        ?: releaseSigningProperties.getProperty(key)?.takeIf { it.isNotBlank() }
val releaseStoreFile = releaseSigning("ZIGS_UPLOAD_STORE_FILE", "storeFile")
val releaseStorePassword = releaseSigning("ZIGS_UPLOAD_STORE_PASSWORD", "storePassword")
val releaseKeyAlias = releaseSigning("ZIGS_UPLOAD_KEY_ALIAS", "keyAlias")
val releaseKeyPassword = releaseSigning("ZIGS_UPLOAD_KEY_PASSWORD", "keyPassword")
val releaseSigningValues = listOf(releaseStoreFile, releaseStorePassword, releaseKeyAlias, releaseKeyPassword)
val releaseSigningConfigured = releaseSigningValues.all { it != null }
require(releaseSigningConfigured || releaseSigningValues.all { it == null }) {
    "Set all four upload key values (store file, store password, key alias, key password) or none."
}

val zigsVersionCode = (providers.gradleProperty("zigsVersionCode").orNull
    ?: providers.environmentVariable("ZIGS_VERSION_CODE").orNull ?: "1").toInt()
val zigsVersionName = providers.gradleProperty("zigsVersionName").orNull
    ?: providers.environmentVariable("ZIGS_VERSION_NAME").orNull ?: "0.1.0"
val flexaPublishableKey = (providers.gradleProperty("zigsFlexaPublishableKey").orNull
    ?: providers.environmentVariable("ZIGS_FLEXA_PUBLISHABLE_KEY").orNull ?: "").trim()
require(flexaPublishableKey.isEmpty() || flexaPublishableKey.matches(Regex("[A-Za-z0-9_\\-]{8,128}"))) {
    "zigsFlexaPublishableKey must be empty or an alphanumeric Flexa publishable key."
}
require(zigsVersionCode in 1..2_100_000_000) { "zigsVersionCode must be between 1 and 2100000000." }
require(zigsVersionName.matches(Regex("\\d+\\.\\d+\\.\\d+([-.][0-9A-Za-z.]+)?"))) {
    "zigsVersionName must look like 1.2.3 or 1.2.3-beta.1."
}

android {
    namespace = "app.zigs.android"
    compileSdk {
        version = release(37) { minorApiLevel = 2 }
    }
    buildToolsVersion = "36.0.0"
    ndkVersion = "28.2.13676358"

    defaultConfig {
        applicationId = "app.zigs.android"
        minSdk = 33
        targetSdk = 36
        versionCode = zigsVersionCode
        versionName = zigsVersionName
        ndk { abiFilters.addAll(listOf("arm64-v8a", "x86_64")) }
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
        manifestPlaceholders["websiteConnectionEnabled"] = websiteConnectionEnabled.toString()
        manifestPlaceholders["websiteBrowserPackage"] = websiteBrowserPackage.ifEmpty { "com.android.chrome" }
        buildConfigField("String", "WEBSITE_BROWSER_PACKAGE", "\"$websiteBrowserPackage\"")
        buildConfigField("String", "FLEXA_PUBLISHABLE_KEY", "\"$flexaPublishableKey\"")
        buildConfigField("String", "WEBSITE_BROWSER_CERTIFICATE", "\"${websiteBrowserCertificate.lowercase()}\"")
    }

    signingConfigs {
        if (releaseSigningConfigured) {
            create("release") {
                storeFile = rootProject.file(releaseStoreFile!!)
                storePassword = releaseStorePassword
                keyAlias = releaseKeyAlias
                keyPassword = releaseKeyPassword
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            ndk { debugSymbolLevel = "SYMBOL_TABLE" }
            if (releaseSigningConfigured) signingConfig = signingConfigs.getByName("release")
        }
    }

    packaging {
        jniLibs { useLegacyPackaging = false }
    }

    externalNativeBuild {
        cmake {
            path = file("src/main/cpp/CMakeLists.txt")
            version = "3.22.1"
        }
    }

    buildFeatures {
        compose = true
        buildConfig = true
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    sourceSets["main"].assets.srcDir(layout.buildDirectory.dir("generated/zigs-brand"))
    sourceSets["main"].assets.srcDir(layout.buildDirectory.dir("generated/zigs-prover"))
    sourceSets["main"].res.srcDir(layout.buildDirectory.dir("generated/zigs-res"))
    sourceSets["androidTest"].assets.srcDir(layout.buildDirectory.dir("generated/solana-test-vectors"))
}

kotlin.compilerOptions.jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17)

val stageBrand by tasks.registering(Copy::class) {
    from("../../web/assets/brand/rail-zebra.png")
    from("../../web/assets/portfolio-fluted-zebra.png")
    from("../../web/assets/wallet-identity/pebbled-leather.png")
    from("../../web/assets/education") {
        include("ironwood-scene.webp", "helius-ring-scene.webp", "payment-packet.webp")
    }
    into(layout.buildDirectory.dir("generated/zigs-brand"))
}
val stageIcon by tasks.registering(Copy::class) {
    from("../../ios/Zigs/Assets.xcassets/AppIcon.appiconset/ios-1024.png") {
        rename { "zigs_launcher.png" }
    }
    from("../../web/assets") {
        include("plan-3d-individual.png", "plan-3d-pro.png", "plan-3d-enterprise.png")
        rename { it.replace('-', '_') }
    }
    into(layout.buildDirectory.dir("generated/zigs-res/drawable-nodpi"))
}
val stageProverSelfTest by tasks.registering(Sync::class) {
    from("../../web/sol/prover/selftest-1x2.json")
    from("../../web/sol/prover/runtime") {
        include("LICENSE-APACHE", "LICENSE-MIT")
        into("licenses/zopro")
    }
    into(layout.buildDirectory.dir("generated/zigs-prover"))
}
tasks.named("preBuild").configure { dependsOn(stageBrand, stageIcon, stageProverSelfTest) }
val stageSolanaVectors by tasks.registering(Sync::class) {
    from("../../wasm-sol/vectors/plain") {
        include("mainnet-s3-send-usdc.*", "mainnet-changed-data.*")
    }
    into(layout.buildDirectory.dir("generated/solana-test-vectors"))
}
tasks.matching { it.name == "preDebugAndroidTestBuild" }.configureEach { dependsOn(stageSolanaVectors) }

dependencies {
    implementation(platform("androidx.compose:compose-bom:2025.10.01"))
    implementation("androidx.compose.foundation:foundation")
    implementation("androidx.compose.material3:material3")
    implementation("androidx.activity:activity-compose:1.11.0")
    implementation("androidx.browser:browser:1.9.0")
    implementation("androidx.lifecycle:lifecycle-viewmodel-ktx:2.9.4")
    implementation("androidx.lifecycle:lifecycle-runtime-compose:2.9.4")
    implementation("com.squareup.okhttp3:okhttp:4.12.0")
    implementation("info.guardianproject:tor-android:0.4.9.17")
    implementation("org.bouncycastle:bcprov-jdk18on:1.87")
    implementation("com.google.zxing:core:3.5.4")
    implementation("co.flexa:spend:1.1.3")
    androidTestImplementation("androidx.test:runner:1.7.0")
    androidTestImplementation("androidx.test.ext:junit:1.3.0")
}
