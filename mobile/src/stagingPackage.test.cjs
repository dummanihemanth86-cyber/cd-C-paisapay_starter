'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const appConfig = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'app.json'), 'utf8')).expo;
const eas = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'eas.json'), 'utf8'));
const resolveExpoConfig = require('../app.config.js');

function configForDeployment(deploymentEnv) {
  const previous = process.env.EXPO_PUBLIC_DEPLOYMENT_ENV;
  if (deploymentEnv === undefined) delete process.env.EXPO_PUBLIC_DEPLOYMENT_ENV;
  else process.env.EXPO_PUBLIC_DEPLOYMENT_ENV = deploymentEnv;
  try {
    return resolveExpoConfig({ config: appConfig });
  } finally {
    if (previous === undefined) delete process.env.EXPO_PUBLIC_DEPLOYMENT_ENV;
    else process.env.EXPO_PUBLIC_DEPLOYMENT_ENV = previous;
  }
}

function profilePackage(profileName) {
  const profile = eas.build[profileName];
  assert.ok(profile, `EAS profile ${profileName} must exist`);
  return configForDeployment(profile.env?.EXPO_PUBLIC_DEPLOYMENT_ENV).android.package;
}

test('User Staging release uses its own package and the approved staging API', () => {
  const staging = eas.build.staging;
  assert.equal(staging.env.EXPO_PUBLIC_DEPLOYMENT_ENV, 'staging');
  assert.equal(staging.env.EXPO_PUBLIC_API_URL, 'https://paisapay-api-staging.onrender.com');
  assert.equal(profilePackage('staging'), 'com.paisapay.app.staging');
});

test('User Production releases keep the original package ID', () => {
  assert.equal(eas.build['production-apk'].env.EXPO_PUBLIC_DEPLOYMENT_ENV, 'production');
  assert.equal(eas.build.production.env.EXPO_PUBLIC_DEPLOYMENT_ENV, 'production');
  assert.equal(profilePackage('production-apk'), 'com.paisapay.app');
  assert.equal(profilePackage('production'), 'com.paisapay.app');
});

test('local and preview configurations retain the app.json package', () => {
  assert.equal(configForDeployment(undefined).android.package, appConfig.android.package);
});
