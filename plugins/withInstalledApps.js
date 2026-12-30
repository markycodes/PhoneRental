const { withAndroidManifest } = require('@expo/config-plugins');

module.exports = (config) =>
  withAndroidManifest(config, (modConfig) => {
    const manifest = modConfig.modResults.manifest;
    const permissions = manifest['uses-permission'] ?? [];
    const bluetoothPermissions = [
      {
        name: 'android.permission.BLUETOOTH_SCAN',
        flags: ['neverForLocation'],
      },
      { name: 'android.permission.BLUETOOTH_CONNECT' },
      { name: 'android.permission.BLUETOOTH', maxSdkVersion: '30' },
      { name: 'android.permission.BLUETOOTH_ADMIN', maxSdkVersion: '30' },
      { name: 'android.permission.ACCESS_FINE_LOCATION' },
      { name: 'android.permission.ACCESS_WIFI_STATE' },
      { name: 'android.permission.CHANGE_WIFI_STATE' },
      { name: 'android.permission.ACCESS_NETWORK_STATE' },
      { name: 'android.permission.NEARBY_WIFI_DEVICES' },
    ];

    bluetoothPermissions.forEach(({ name, flags, maxSdkVersion }) => {
      const permission = permissions.find((item) => item.$?.['android:name'] === name);
      const attributes = {
        'android:name': name,
        ...(flags ? { 'android:usesPermissionFlags': flags.join('|') } : {}),
        ...(maxSdkVersion ? { 'android:maxSdkVersion': maxSdkVersion } : {}),
      };
      if (permission) {
        permission.$ = { ...permission.$, ...attributes };
        if (!maxSdkVersion) {
          delete permission.$['android:maxSdkVersion'];
        }
      } else {
        permissions.push({ $: attributes });
      }
    });
    manifest['uses-permission'] = permissions;

    const queries = manifest.queries ?? [];
    const hasLauncherQuery = queries.some((query) =>
      query.intent?.some((intent) =>
        intent.action?.some((action) => action.$?.['android:name'] === 'android.intent.action.MAIN') &&
        intent.category?.some((category) => category.$?.['android:name'] === 'android.intent.category.LAUNCHER'),
      ),
    );

    if (!hasLauncherQuery) {
      queries.push({
        intent: [
          {
            action: [{ $: { 'android:name': 'android.intent.action.MAIN' } }],
            category: [{ $: { 'android:name': 'android.intent.category.LAUNCHER' } }],
          },
        ],
      });
    }

    manifest.queries = queries;

    const mainActivity = (manifest.application?.[0]?.activity ?? []).find((activity) =>
      activity.$?.['android:name']?.endsWith('MainActivity'),
    );
    if (mainActivity) {
      const filters = mainActivity['intent-filter'] ?? [];
      const hasHomeFilter = filters.some((filter) =>
        filter.action?.some((action) => action.$?.['android:name'] === 'android.intent.action.MAIN') &&
        filter.category?.some((category) => category.$?.['android:name'] === 'android.intent.category.HOME'),
      );
      if (!hasHomeFilter) {
        filters.push({
          action: [{ $: { 'android:name': 'android.intent.action.MAIN' } }],
          category: [
            { $: { 'android:name': 'android.intent.category.HOME' } },
            { $: { 'android:name': 'android.intent.category.DEFAULT' } },
          ],
        });
        mainActivity['intent-filter'] = filters;
      }
    }

    return modConfig;
  });
