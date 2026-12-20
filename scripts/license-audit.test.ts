// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, test } from 'bun:test'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { testFolder } from '../packages/core/src/testing.ts'
import { compatible, gradleLibraries, pods, pomLicense, spdxOfPom } from './license-audit.ts'

describe('license audit', () => {
  test('reads SPDX expressions: any side of OR, all of AND', () => {
    expect(compatible('MIT')).toBe(true)
    expect(compatible('(MIT OR GPL-2.0-only)')).toBe(true)
    expect(compatible('MIT AND GPL-2.0-only')).toBe(false)
    expect(compatible('GPL-2.0-only')).toBe(false)
    expect(compatible('GPL-3.0+')).toBe(true)
    expect(compatible('SSPL-1.0')).toBe(false)
    expect(compatible('UNKNOWN')).toBe(false)
  })

  test('reads crates’ expressions: brackets, AND before OR, WITH, and Cargo’s old slash', () => {
    expect(compatible('(MIT OR Apache-2.0) AND Unicode-3.0')).toBe(true)
    expect(compatible('(Apache-2.0 OR MIT) AND GPL-2.0-only')).toBe(false)
    expect(compatible('GPL-2.0-only AND MIT OR Apache-2.0')).toBe(true)
    expect(compatible('MIT AND (GPL-2.0-only OR SSPL-1.0)')).toBe(false)
    expect(compatible('Apache-2.0 WITH LLVM-exception OR Apache-2.0 OR MIT')).toBe(true)
    expect(compatible('GPL-2.0-only WITH Classpath-exception-2.0')).toBe(false)
    expect(compatible('MIT/Apache-2.0')).toBe(true)
    expect(compatible('Apache-2.0 / MIT')).toBe(true)
    expect(compatible('')).toBe(false)
  })

  test('reads each pod in Podfile.lock, with its spec’s licence, and nothing without a prebuild', () => {
    const dir = testFolder('pods')
    expect(pods(dir)).toBeNull()
    writeFileSync(
      join(dir, 'Podfile.lock'),
      [
        'PODS:',
        '  - ExpoVideo (58.0.11):',
        '    - ExpoModulesCore',
        '  - React-Core (0.88.0):',
        '    - React-Core/Default (= 0.88.0)',
        '  - React-Core/Default (0.88.0):',
        '    - React-cxxreact',
        '  - "Unspecced (1.0.0)"',
        '',
        'DEPENDENCIES:',
        '  - ExpoVideo (from `../node_modules/expo-video/ios`)',
        '',
      ].join('\n'),
    )
    const specs = join(dir, 'Pods/Local Podspecs')
    mkdirSync(specs, { recursive: true })
    writeFileSync(join(specs, 'ExpoVideo.podspec.json'), JSON.stringify({ license: 'MIT' }))
    writeFileSync(
      join(specs, 'React-Core.podspec.json'),
      JSON.stringify({ license: { type: 'MIT', file: 'LICENSE' } }),
    )
    expect(pods(dir)).toEqual(
      new Map([
        ['ExpoVideo@58.0.11', 'MIT'],
        ['React-Core@0.88.0', 'MIT'],
        ['Unspecced@1.0.0', 'UNKNOWN'],
      ]),
    )
  })

  test('reads the libraries Gradle resolved: rewritten versions and libraries, not constraints or projects', () => {
    const tree = [
      'releaseRuntimeClasspath - Resolved configuration for runtime for variant: release',
      '+--- project :expo',
      '|    +--- androidx.core:core-ktx:1.17.0 -> 1.18.0 (*)',
      '|    +--- com.facebook.react:react-android -> io.github.react-native-tvos:react-android:0.88.0-0 (*)',
      '|    +--- androidx.camera:camera-mlkit-vision:1.6.0 (c)',
      '|    \\--- org.jetbrains:annotations:23.0.0',
      '\\--- com.squareup.okhttp3:okhttp:{strictly 4.12.0} -> 4.12.0',
    ].join('\n')
    expect([...gradleLibraries(tree)].sort()).toEqual([
      'androidx.core:core-ktx:1.18.0',
      'com.squareup.okhttp3:okhttp:4.12.0',
      'io.github.react-native-tvos:react-android:0.88.0-0',
      'org.jetbrains:annotations:23.0.0',
    ])
  })

  test('names a POM’s licence in SPDX, from its words or its address', () => {
    expect(spdxOfPom('The Apache Software License, Version 2.0')).toBe('Apache-2.0')
    expect(spdxOfPom('APACHE-2')).toBe('Apache-2.0')
    expect(spdxOfPom('Apache License', 'https://www.apache.org/licenses/LICENSE-2.0.txt')).toBe(
      'Apache-2.0',
    )
    expect(spdxOfPom('MIT License')).toBe('MIT')
    expect(spdxOfPom('New BSD License')).toBe('BSD-3-Clause')
    expect(spdxOfPom('Android Software Development Kit License')).toBe(
      'Android Software Development Kit License',
    )
    expect(compatible(spdxOfPom('Android Software Development Kit License'))).toBe(false)
  })

  test('reads a POM’s licences as a choice, or its parent’s when it has none', () => {
    const dir = testFolder('poms')
    const pom = (name: string, body: string) => {
      writeFileSync(join(dir, `${name}.pom`), `<project>${body}</project>`)
    }
    pom(
      'dual',
      '<licenses><license><name>BSD 2-Clause</name></license><license><name>The Apache License, Version 2.0</name></license></licenses>',
    )
    pom(
      'child',
      '<parent><groupId>g</groupId><artifactId>parent</artifactId><version>1</version></parent>',
    )
    pom('parent', '<licenses><license><name>MIT</name></license></licenses>')
    pom('bare', '')
    const find = (_g: string, artifact: string) => {
      const file = join(dir, `${artifact}.pom`)
      return ['dual', 'child', 'parent', 'bare'].includes(artifact) ? file : undefined
    }
    expect(pomLicense(find, 'g', 'dual', '1')).toBe('BSD-2-Clause OR Apache-2.0')
    expect(pomLicense(find, 'g', 'child', '1')).toBe('MIT')
    expect(pomLicense(find, 'g', 'bare', '1')).toBe('UNKNOWN')
    expect(pomLicense(find, 'g', 'missing', '1')).toBe('UNKNOWN (no POM)')
  })
})
