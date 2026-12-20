import org.jetbrains.kotlin.gradle.dsl.JvmTarget
import org.jetbrains.kotlin.gradle.tasks.KotlinCompile
import java.io.FileInputStream
import java.util.Properties

plugins {
    alias(libs.plugins.android)
    alias(libs.plugins.detekt)
}

val keystorePropertiesFile: File = rootProject.file("keystore.properties")
val keystoreProperties = Properties()
if (keystorePropertiesFile.exists()) {
    keystoreProperties.load(FileInputStream(keystorePropertiesFile))
}

fun hasSigningVars(): Boolean {
    return providers.environmentVariable("SIGNING_KEY_ALIAS").orNull != null &&
        providers.environmentVariable("SIGNING_KEY_PASSWORD").orNull != null &&
        providers.environmentVariable("SIGNING_STORE_FILE").orNull != null &&
        providers.environmentVariable("SIGNING_STORE_PASSWORD").orNull != null
}

base {
    val versionCode = project.property("VERSION_CODE").toString().toInt()
    archivesName = "browser-$versionCode"
}

android {
    namespace = "ch.rosenweg4303.browser"
    compileSdk {
        version = release(project.libs.versions.app.build.compileSDKVersion.get().toInt()) {
            minorApiLevel = project.libs.versions.app.build.compileSDKMinor.get().toInt()
        }
    }

    defaultConfig {
        applicationId = project.property("APP_ID").toString()
        minSdk = project.libs.versions.app.build.minimumSDK.get().toInt()
        targetSdk = project.libs.versions.app.build.targetSDK.get().toInt()
        versionName = project.property("VERSION_NAME").toString()
        versionCode = project.property("VERSION_CODE").toString().toInt()
    }

    // GeckoView bringt ~90 MB native Bibliotheken je Prozessor-Typ: eine APK je Typ (Plan 3.7,
    // Entscheid Stefan 20.12.2026). Die Anlage erkennt den Typ an lib/<abi>/, das Telefon laedt nur
    // seine. Gleicher versionCode fuer beide (Rosenweg Geraet vergleicht die Pruefsumme). Das AAB
    // fuer Google Play teilt selbst.
    splits {
        abi {
            // Play-AAB baut ein eigener Gradle-Lauf mit -ProsenwegPlay=true: AGP kann Splits und
            // Bundle mit shrinkResources nicht zusammen (issuetracker.google.com/402800800)
            isEnable = !project.hasProperty("rosenwegPlay")
            reset()
            include("arm64-v8a", "armeabi-v7a")
            isUniversalApk = false
        }
    }

    signingConfigs {
        if (keystorePropertiesFile.exists()) {
            register("release") {
                keyAlias = keystoreProperties.getProperty("keyAlias")
                keyPassword = keystoreProperties.getProperty("keyPassword")
                storeFile = file(keystoreProperties.getProperty("storeFile"))
                storePassword = keystoreProperties.getProperty("storePassword")
            }
        } else if (hasSigningVars()) {
            register("release") {
                keyAlias = providers.environmentVariable("SIGNING_KEY_ALIAS").get()
                keyPassword = providers.environmentVariable("SIGNING_KEY_PASSWORD").get()
                storeFile = file(providers.environmentVariable("SIGNING_STORE_FILE").get())
                storePassword = providers.environmentVariable("SIGNING_STORE_PASSWORD").get()
            }
        } else {
            logger.warn("Warning: No signing config found. Build will be unsigned.")
        }
    }

    buildFeatures {
        buildConfig = true
    }

    buildTypes {
        debug {
            // Anderes Paket und andere Signatur: bekommt von Rosenweg Geraet nie einen Zugang (gewollt)
            applicationIdSuffix = ".debug"
        }
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            if (keystorePropertiesFile.exists() || hasSigningVars()) {
                signingConfig = signingConfigs.getByName("release")
            }
        }
    }

    sourceSets {
        getByName("main").java.directories.add("src/main/kotlin")
        getByName("test").java.directories.add("src/test/kotlin")
    }

    compileOptions {
        val v = JavaVersion.valueOf(libs.versions.app.build.javaVersion.get())
        sourceCompatibility = v
        targetCompatibility = v
    }

    dependenciesInfo {
        includeInApk = false
    }

    packaging {
        jniLibs {
            // GeckoView-Bibliotheken gepackt: APK ~80 statt ~200 MB je Typ (Download je Telefon und
            // Update, auch ueber den adb-Tunnel); dafuer entpackt Android sie bei der Installation
            // (~70 MB mehr Speicher). Entscheid Stefan 20.12.2026.
            useLegacyPackaging = true
        }
    }

    tasks.withType<KotlinCompile> {
        compilerOptions {
            jvmTarget.set(JvmTarget.fromTarget(project.libs.versions.app.build.kotlinJVMTarget.get()))
            // auch veraltete GeckoView-Aufrufe (Mozilla entfernt sie nach @DeprecationSchedule) sind Fehler
            allWarningsAsErrors.set(true)
        }
    }

    lint {
        checkReleaseBuilds = false
        abortOnError = true
        warningsAsErrors = false
        lintConfig = rootProject.file("lint.xml")
    }
}

detekt {
    config.setFrom("$rootDir/detekt.yml")
    buildUponDefaultConfig = true
    allRules = false
}

dependencies {
    implementation(project(":kern"))
    implementation(libs.geckoview)
    implementation(libs.androidx.core)
    implementation(libs.kotlinx.coroutines.android)
    testImplementation(libs.junit)
}

// detekt 1.23.x kennt als --jvm-target hoechstens 22 und laeuft nicht auf JDK 25 (CI: detekt-Job mit JDK 21)
tasks.withType<io.gitlab.arturbosch.detekt.Detekt>().configureEach { jvmTarget = "22" }
tasks.withType<io.gitlab.arturbosch.detekt.DetektCreateBaselineTask>().configureEach { jvmTarget = "22" }
