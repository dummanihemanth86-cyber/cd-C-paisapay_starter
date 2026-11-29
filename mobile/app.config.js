'use strict';

module.exports = ({ config }) => {
  const deploymentEnv = process.env.EXPO_PUBLIC_DEPLOYMENT_ENV;
  const basePackage = config.android?.package;

  if (deploymentEnv && !['staging', 'production'].includes(deploymentEnv)) {
    throw new Error('PaisaPay deployment environment must be staging or production.');
  }

  return {
    ...config,
    android: {
      ...config.android,
      package: deploymentEnv === 'staging' ? `${basePackage}.staging` : basePackage,
    },
  };
};
