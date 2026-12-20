import org.jetbrains.kotlin.gradle.dsl.JvmTarget

// Lesezeichen-Kern ohne Android: Nextcloud-Bookmarks-Schnittstelle und Abgleich. Reines Kotlin,
// damit die Tests ohne Emulator laufen (Plan docs/plans/rosenweg-browser.md 3.3).
plugins {
    alias(libs.plugins.kotlinJvm)
    alias(libs.plugins.detekt)
}

java {
    val v = JavaVersion.valueOf(libs.versions.app.build.javaVersion.get())
    sourceCompatibility = v
    targetCompatibility = v
}

kotlin {
    compilerOptions {
        jvmTarget.set(JvmTarget.fromTarget(libs.versions.app.build.kotlinJVMTarget.get()))
        allWarningsAsErrors.set(true)
    }
}

detekt {
    config.setFrom("$rootDir/detekt.yml")
    buildUponDefaultConfig = true
    allRules = false
}

dependencies {
    implementation(libs.kotlinx.serialization.json)
    testImplementation(libs.junit)
}

tasks.withType<io.gitlab.arturbosch.detekt.Detekt>().configureEach { jvmTarget = "22" }
tasks.withType<io.gitlab.arturbosch.detekt.DetektCreateBaselineTask>().configureEach { jvmTarget = "22" }
