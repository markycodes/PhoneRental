import AsyncStorage from '@react-native-async-storage/async-storage';
import * as DocumentPicker from 'expo-document-picker';
import { File, Paths } from 'expo-file-system';
import { requireOptionalNativeModule } from 'expo-modules-core';
import { StatusBar } from 'expo-status-bar';
import { VideoView, useVideoPlayer } from 'expo-video';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { verifyActivationCode } from './src/license/activation';
import { confirmLicenseActivation } from './src/license/license-api';
import {
  Alert,
  AppState,
  BackHandler,
  Image,
  Pressable,
  ScrollView,
  SafeAreaView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from 'react-native';

type InstalledApp = {
  name: string;
  packageName: string;
  iconBase64: string;
};

type InstalledAppsModule = {
  getInstalledApps: () => Promise<InstalledApp[]>;
  launchApp: (packageName: string) => Promise<void>;
  canDrawRentalTimerOverlay: () => Promise<boolean>;
  requestRentalTimerOverlayPermission: () => Promise<boolean>;
  startRentalTimerOverlay: (deadlineMs: number) => Promise<boolean>;
  stopRentalTimerOverlay: () => Promise<boolean>;
  requestWifiPermissions: () => Promise<boolean>;
  getWifiStatus: () => Promise<WifiStatus>;
  scanWifiNetworks: () => Promise<WifiScanResult>;
  suggestWifiNetwork: (
    ssid: string,
    password: string,
    security: WifiNetworkSecurity,
  ) => Promise<string>;
  hasOwnerPassword: () => Promise<boolean>;
  registerOwnerPassword: (password: string) => Promise<boolean>;
  verifyOwnerPassword: (password: string) => Promise<boolean>;
  getActivationDeviceId: () => Promise<string>;
  getStoredActivationCode: () => Promise<string | null>;
  storeActivationCode: (code: string) => Promise<boolean>;
  connectCoinSlot: () => Promise<boolean>;
  getCoinSlotState: () => Promise<{ state: string; detail: string }>;
  getDeviceDiagnostics: () => Promise<DeviceDiagnostics>;
  getDeviceOwnerControls: () => Promise<DeviceOwnerControls>;
  setDefaultLauncher: (enabled: boolean) => Promise<boolean>;
  setAutoStartOnBoot: (enabled: boolean) => Promise<boolean>;
  setDeviceKioskMode: (enabled: boolean, packageNames: string[]) => Promise<boolean>;
  setDeviceSystemUiPolicy: (
    hideStatusBar: boolean,
    hideNavigationBar: boolean,
    disableKeyguard: boolean,
  ) => Promise<boolean>;
  setSettingsAppHidden: (hidden: boolean) => Promise<boolean>;
  setCameraDisabled: (disabled: boolean) => Promise<boolean>;
  setScreenCaptureDisabled: (disabled: boolean) => Promise<boolean>;
  grantRequiredRuntimePermissions: () => Promise<{ permission: string; granted: boolean }[]>;
  exitDeviceKiosk: () => Promise<boolean>;
  readCoinEvents: () => Promise<CoinEvent[]>;
  setCoinAcceptorArmed: (armed: boolean) => Promise<void>;
  setSmartChargingThresholds: (startPercent: number, stopPercent: number) => Promise<boolean>;
  isDeviceOwner: () => Promise<boolean>;
  startKioskMode: (packageNames: string[]) => Promise<boolean>;
  stopKioskMode: () => Promise<boolean>;
  getPreparedAppUpdate: () => Promise<{ available: boolean; version: string; versionCode: number; message: string }>;
  prepareAppUpdate: (url: string) => Promise<{ available: boolean; version: string; versionCode: number; message: string }>;
  openPreparedAppUpdate: () => Promise<string>;
};

type CoinEvent = {
  pulses: number;
  valuePhp: number;
  accepted: boolean;
  raw: string;
  receivedAtMs: number;
};

type KioskSettings = {
  coinTimeRates: CoinTimeRate[];
  enabledAppPackageNames: string[];
  chargeStartPercent: number;
  chargeStopPercent: number;
  testingMode: boolean;
  attractVideoUri: string | null;
  attractLogoUri: string | null;
  displayName: string;
};

type CoinTimeRate = {
  coinValuePhp: number;
  minutes: number;
};

type WifiNetworkSecurity = 'open' | 'wpa2' | 'wpa3' | 'enterprise' | 'unsupported';

type WifiNetwork = {
  ssid: string;
  security: WifiNetworkSecurity;
  signalDbm: number;
  frequencyMhz: number;
};

type WifiScanResult = {
  networks: WifiNetwork[];
  scanRequested: boolean;
  detail: string;
};

type WifiStatus = {
  wifiEnabled: boolean;
  connected: boolean;
  ssid: string | null;
  ipAddress: string | null;
  linkSpeedMbps: number | null;
  ssidAccessAvailable: boolean;
};

type DeviceDiagnostics = {
  manufacturer: string;
  model: string;
  brand: string;
  device: string;
  androidVersion: string;
  androidApi: number;
  securityPatch: string;
  appVersion: string;
  appVersionCode: number;
  deviceOwner: boolean;
  deviceAdminActive: boolean;
  secureLockScreen: boolean;
  developerOptionsEnabled: boolean;
  adbEnabled: boolean;
  deviceProvisioned: boolean;
  lockTaskState: string;
  totalStorageBytes: number;
  freeStorageBytes: number;
  appDataBytes: number;
  appCacheBytes: number;
  batteryPercent: number;
  batteryCharging: boolean;
  batteryTemperatureC: number;
};

type DeviceOwnerControls = {
  defaultLauncher: boolean;
  kioskMode: boolean;
  autoStartOnBoot: boolean;
  hideStatusBar: boolean;
  hideNavigationBar: boolean;
  disableKeyguard: boolean;
  settingsAppHidden: boolean;
  cameraDisabled: boolean;
  screenCaptureDisabled: boolean;
};

type Screen =
  | 'ownerCheck'
  | 'licenseActivation'
  | 'ownerSetup'
  | 'ownerAuth'
  | 'ownerUnavailable'
  | 'attract'
  | 'welcome'
  | 'payment'
  | 'rental'
  | 'expired'
  | 'admin';

type AdminSection = 'overview' | 'apps' | 'rental' | 'device' | 'wifi' | 'health' | 'updates';

const ADMIN_SECTIONS: { id: AdminSection; label: string; icon: string; description: string }[] = [
  { id: 'overview', label: 'Overview', icon: '◫', description: 'Kiosk status and quick access' },
  { id: 'apps', label: 'Apps & testing', icon: '▦', description: 'Customer apps and test mode' },
  { id: 'rental', label: 'Rental settings', icon: '₱', description: 'Rates and welcome screen' },
  { id: 'device', label: 'Device controls', icon: '▣', description: 'Lock Task and Android policies' },
  { id: 'wifi', label: 'Wi-Fi', icon: '⌁', description: 'Connection status and nearby networks' },
  { id: 'health', label: 'Device health', icon: '◈', description: 'Security, storage, and battery' },
  { id: 'updates', label: 'App updates', icon: '↻', description: 'Install a signed APK update' },
];

const SETTINGS_KEY = 'loop-kiosk-settings-v3';
const RENTAL_ENDS_AT_KEY = 'loop-rental-ends-at';
const APP_UPDATE_APK_URL =
  'https://drive.google.com/file/d/1J-SKKiO6oWY5m8xUrfPHbSUf69KXu3oW/view?usp=sharing';
const AUTO_UPDATE_CHECKED_AT_KEY = 'loop-kiosk-auto-update-checked-at-v2';
const DISMISSED_UPDATE_VERSION_KEY = 'loop-kiosk-dismissed-update-version-v1';
const AUTO_UPDATE_INTERVAL_MS = 6 * 60 * 60 * 1000;
const MAX_ATTRACT_LOGO_BYTES = 5 * 1024 * 1024;
const DEFAULT_SETTINGS: KioskSettings = {
  coinTimeRates: [
    { coinValuePhp: 1, minutes: 1 },
    { coinValuePhp: 5, minutes: 5 },
    { coinValuePhp: 10, minutes: 10 },
    { coinValuePhp: 20, minutes: 20 },
  ],
  enabledAppPackageNames: [],
  chargeStartPercent: 20,
  chargeStopPercent: 90,
  testingMode: false,
  attractVideoUri: null,
  attractLogoUri: null,
  displayName: 'Loop Rental',
};

const installedAppsModule =
  requireOptionalNativeModule<InstalledAppsModule>('InstalledApps');

function formatMoney(amount: number) {
  return `₱${amount.toLocaleString('en-PH')}`;
}

function wifiSecurityLabel(security: WifiNetworkSecurity) {
  switch (security) {
    case 'open': return 'Open';
    case 'wpa2': return 'WPA2';
    case 'wpa3': return 'WPA3';
    case 'enterprise': return 'Enterprise';
    case 'unsupported': return 'Unsupported security';
  }
}

function formatBytes(bytes: number) {
  if (!Number.isFinite(bytes) || bytes < 0) return 'Unavailable';
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let amount = bytes / 1024;
  let unitIndex = 0;
  while (amount >= 1024 && unitIndex < units.length - 1) {
    amount /= 1024;
    unitIndex += 1;
  }
  return `${amount.toFixed(amount >= 10 ? 0 : 1)} ${units[unitIndex]}`;
}

function formatTime(seconds: number) {
  const minutes = Math.floor(seconds / 60);
  const remainder = seconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(remainder).padStart(2, '0')}`;
}

function formatDuration(minutes: number) {
  const hours = Math.floor(minutes / 60);
  const remainingMinutes = minutes % 60;
  if (hours === 0) return `${minutes} min`;
  if (remainingMinutes === 0) return `${hours} hr`;
  return `${hours} hr ${remainingMinutes} min`;
}

function formatDurationSeconds(totalSeconds: number) {
  const wholeMinutes = Math.floor(totalSeconds / 60);
  const remainingSeconds = totalSeconds % 60;
  if (remainingSeconds === 0) return formatDuration(wholeMinutes);
  if (wholeMinutes === 0) return `${remainingSeconds} sec`;
  return `${formatDuration(wholeMinutes)} ${remainingSeconds} sec`;
}

function secondsForCoinValue(valuePhp: number, rates: CoinTimeRate[]) {
  const baseRate = rates
    .filter((rate) => rate.coinValuePhp <= valuePhp)
    .sort((left, right) => right.coinValuePhp - left.coinValuePhp)[0]
    ?? rates.slice().sort((left, right) => left.coinValuePhp - right.coinValuePhp)[0];
  if (!baseRate) return 0;
  return Math.floor((baseRate.minutes * 60 * valuePhp) / baseRate.coinValuePhp);
}

function Header({
  coinSlotConnected,
  adminTapProgress,
  onLogoTap,
  displayName,
  logoUri,
  immersive = false,
}: {
  coinSlotConnected: boolean;
  adminTapProgress: number;
  onLogoTap: () => void;
  displayName: string;
  logoUri: string | null;
  immersive?: boolean;
}) {
  return (
    <View style={[styles.header, immersive && styles.headerImmersive]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Admin settings shortcut. Tap five times${adminTapProgress > 0 ? `, ${5 - adminTapProgress} more taps` : ''}.`}
        onPress={onLogoTap}
        hitSlop={10}
        style={[styles.brand, immersive && styles.brandImmersive]}
      >
        {logoUri ? (
          <Image
            accessibilityLabel={`${displayName} logo`}
            pointerEvents="none"
            resizeMode="contain"
            source={{ uri: logoUri }}
            style={styles.brandLogo}
          />
        ) : (
          <View pointerEvents="none" style={styles.brandMark}><View style={styles.brandMarkInner} /></View>
        )}
        <Text numberOfLines={1} pointerEvents="none" style={[styles.brandName, immersive && styles.immersiveHeaderText]}>{displayName}</Text>
        <Text pointerEvents="none" style={[styles.brandMode, immersive && styles.immersiveHeaderMuted]}>PHONE RENTAL KIOSK</Text>
      </Pressable>
      <View style={[styles.statusPill, immersive && styles.statusPillImmersive]}>
        <View style={[styles.statusDot, !coinSlotConnected && styles.statusDotOffline]} />
        <Text style={[styles.statusText, immersive && styles.immersiveHeaderText]}>
          {adminTapProgress > 0
            ? `TAP ${5 - adminTapProgress} MORE TIMES`
            : coinSlotConnected
              ? 'COIN SLOT CONNECTED'
              : 'COIN SLOT NOT CONNECTED'}
        </Text>
      </View>
    </View>
  );
}

export default function App() {
  const { width: windowWidth } = useWindowDimensions();
  const compactAdmin = windowWidth < 760;
  const [adminSection, setAdminSection] = useState<AdminSection>('overview');
  const [screen, setScreen] = useState<Screen>(
    installedAppsModule ? 'licenseActivation' : 'ownerUnavailable',
  );
  const [activationDeviceId, setActivationDeviceId] = useState('');
  const [activationCode, setActivationCode] = useState('');
  const [activationError, setActivationError] = useState('');
  const [activationBusy, setActivationBusy] = useState(false);
  const [licenseActive, setLicenseActive] = useState(false);
  const [settings, setSettings] = useState(DEFAULT_SETTINGS);
  const [draftSettings, setDraftSettings] = useState(DEFAULT_SETTINGS);
  const [installedApps, setInstalledApps] = useState<InstalledApp[]>([]);
  const [appsStatus, setAppsStatus] = useState<'loading' | 'ready' | 'unsupported' | 'error'>(
    installedAppsModule ? 'loading' : 'unsupported',
  );
  const [appsError, setAppsError] = useState('');
  const [settingsError, setSettingsError] = useState('');
  const [sessionError, setSessionError] = useState('');
  const [wallpaperMessage, setWallpaperMessage] = useState('');
  const [wallpaperBusy, setWallpaperBusy] = useState(false);
  const [logoMessage, setLogoMessage] = useState('');
  const [logoBusy, setLogoBusy] = useState(false);
  const [deviceDiagnostics, setDeviceDiagnostics] = useState<DeviceDiagnostics | null>(null);
  const [deviceDiagnosticsBusy, setDeviceDiagnosticsBusy] = useState(false);
  const [deviceDiagnosticsError, setDeviceDiagnosticsError] = useState('');
  const [wifiStatus, setWifiStatus] = useState<WifiStatus | null>(null);
  const [wifiStatusBusy, setWifiStatusBusy] = useState(false);
  const [wifiStatusError, setWifiStatusError] = useState('');
  const [wifiNetworks, setWifiNetworks] = useState<WifiNetwork[]>([]);
  const [wifiScanBusy, setWifiScanBusy] = useState(false);
  const [wifiScanError, setWifiScanError] = useState('');
  const [wifiScanDetail, setWifiScanDetail] = useState('');
  const [selectedWifiNetwork, setSelectedWifiNetwork] = useState<WifiNetwork | null>(null);
  const [wifiPassword, setWifiPassword] = useState('');
  const [wifiConnectionBusy, setWifiConnectionBusy] = useState(false);
  const [wifiConnectionMessage, setWifiConnectionMessage] = useState('');
  const [wifiConnectionError, setWifiConnectionError] = useState('');
  const [deviceOwnerControls, setDeviceOwnerControls] = useState<DeviceOwnerControls | null>(null);
  const deviceOwnerKioskEnabled = deviceOwnerControls?.kioskMode;
  const [deviceOwnerControlsError, setDeviceOwnerControlsError] = useState('');
  const [deviceOwnerControlBusy, setDeviceOwnerControlBusy] = useState(false);
  const [timerOverlayAllowed, setTimerOverlayAllowed] = useState(false);
  const [timerOverlayBusy, setTimerOverlayBusy] = useState(false);
  const [timerOverlayMessage, setTimerOverlayMessage] = useState('');
  const [coinTotal, setCoinTotal] = useState(0);
  const [coinEventMessage, setCoinEventMessage] = useState('');
  const paymentStartedAtRef = useRef<number | null>(null);
  const [coinSlotState, setCoinSlotState] = useState('disconnected');
  const [coinSlotDetail, setCoinSlotDetail] = useState('Coin slot not connected.');
  const [deviceOwnerEnabled, setDeviceOwnerEnabled] = useState(false);
  const [deviceOwnerCheckComplete, setDeviceOwnerCheckComplete] = useState(false);
  const [coinTimeSeconds, setCoinTimeSeconds] = useState(0);
  const [updateBusy, setUpdateBusy] = useState(false);
  const [updateMessage, setUpdateMessage] = useState('');
  const [availableAppUpdate, setAvailableAppUpdate] = useState<{
    version: string;
    versionCode: number;
  } | null>(null);
  const updateOperationBusy = useRef(false);
  const [secondsRemaining, setSecondsRemaining] = useState(0);
  const [rentalEndsAt, setRentalEndsAt] = useState<number | null>(null);
  const [ownerPassword, setOwnerPassword] = useState('');
  const [ownerPasswordConfirmation, setOwnerPasswordConfirmation] = useState('');
  const [ownerAuthError, setOwnerAuthError] = useState('');
  const [ownerAuthBusy, setOwnerAuthBusy] = useState(false);
  const [pendingOwnerAction, setPendingOwnerAction] = useState<'admin' | 'exitKiosk'>('admin');
  const ownerAuthReturnScreen = useRef<Screen>('welcome');
  const cancelOwnerAuthentication = () => {
    setOwnerAuthError('');
    setOwnerPassword('');
    setPendingOwnerAction('admin');
    setScreen(ownerAuthReturnScreen.current);
  };
  const [appLaunchError, setAppLaunchError] = useState('');
  const logoTapCount = useRef(0);
  const logoTapTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [adminTapProgress, setAdminTapProgress] = useState(0);
  const attractVideoPlayer = useVideoPlayer(settings.attractVideoUri, (player) => {
    player.loop = true;
    player.muted = true;
  });
  const screenRef = useRef(screen);
  const settingsRef = useRef(settings);
  const kioskLockStarted = useRef(false);
  const rentalTimerDeadlineRef = useRef<number | null>(null);
  const coinSlotConnected = coinSlotState === 'connected';
  const canStartRental = coinTimeSeconds > 0;
  const visibleApps = useMemo(
    () => installedApps.filter((app) =>
      settings.enabledAppPackageNames.includes(app.packageName),
    ),
    [installedApps, settings.enabledAppPackageNames],
  );

  const refreshInstalledApps = async () => {
    if (!installedAppsModule) {
      setInstalledApps([]);
      setAppsStatus('unsupported');
      setAppsError('');
      return;
    }
    setAppsStatus('loading');
    setAppsError('');
    try {
      const apps = await installedAppsModule.getInstalledApps();
      setInstalledApps(apps);
      setAppsStatus('ready');
    } catch (error) {
      setAppsStatus('error');
      setAppsError(error instanceof Error ? error.message : 'Unable to scan installed apps.');
    }
  };

  const refreshDeviceDiagnostics = async () => {
    if (!installedAppsModule) {
      setDeviceDiagnostics(null);
      setDeviceDiagnosticsError('Device diagnostics are available in the standalone Android app.');
      return;
    }
    setDeviceDiagnosticsBusy(true);
    setDeviceDiagnosticsError('');
    try {
      const diagnostics = await installedAppsModule.getDeviceDiagnostics();
      setDeviceDiagnostics(diagnostics);
    } catch (error) {
      setDeviceDiagnosticsError(
        error instanceof Error ? error.message : 'Unable to read device diagnostics.',
      );
    } finally {
      setDeviceDiagnosticsBusy(false);
    }
  };

  const refreshWifiStatus = async () => {
    if (!installedAppsModule) {
      setWifiStatus(null);
      setWifiStatusError('Wi-Fi controls are available in the standalone Android app.');
      return;
    }
    setWifiStatusBusy(true);
    setWifiStatusError('');
    try {
      setWifiStatus(await installedAppsModule.getWifiStatus());
    } catch (error) {
      setWifiStatusError(error instanceof Error ? error.message : 'Unable to read Wi-Fi status.');
    } finally {
      setWifiStatusBusy(false);
    }
  };

  const refreshTimerOverlayPermission = useCallback(async () => {
    if (!installedAppsModule) {
      setTimerOverlayAllowed(false);
      setTimerOverlayMessage('The floating timer is available in the standalone Android app.');
      return;
    }
    setTimerOverlayBusy(true);
    setTimerOverlayMessage('');
    try {
      const allowed = await installedAppsModule.canDrawRentalTimerOverlay();
      setTimerOverlayAllowed(allowed);
      setTimerOverlayMessage(
        allowed
          ? 'Floating timer access is enabled.'
          : 'Android requires “Display over other apps” access for the floating timer.',
      );
    } catch (error) {
      setTimerOverlayMessage(error instanceof Error ? error.message : 'Unable to check floating timer access.');
    } finally {
      setTimerOverlayBusy(false);
    }
  }, []);

  const requestTimerOverlayPermission = async () => {
    if (!installedAppsModule) {
      setTimerOverlayMessage('The floating timer is available in the standalone Android app.');
      return;
    }
    setTimerOverlayBusy(true);
    setTimerOverlayMessage('');
    try {
      await installedAppsModule.requestRentalTimerOverlayPermission();
      setTimerOverlayMessage('Enable “Allow display over other apps”, then return to Loop Rental.');
    } catch (error) {
      setTimerOverlayMessage(
        error instanceof Error ? error.message : 'Unable to open Android overlay permission settings.',
      );
    } finally {
      setTimerOverlayBusy(false);
    }
  };

  const ensureRentalTimerOverlay = async (deadline: number) => {
    if (!installedAppsModule || rentalTimerDeadlineRef.current === deadline) return;
    await installedAppsModule.startRentalTimerOverlay(deadline);
    rentalTimerDeadlineRef.current = deadline;
  };

  const stopRentalTimerOverlay = async () => {
    if (!installedAppsModule) return;
    await installedAppsModule.stopRentalTimerOverlay();
    rentalTimerDeadlineRef.current = null;
  };

  const scanWifiNetworks = async () => {
    if (!installedAppsModule) {
      setWifiScanError('Wi-Fi scanning is available in the standalone Android app.');
      return;
    }
    setWifiScanBusy(true);
    setWifiScanError('');
    setWifiScanDetail('');
    setWifiConnectionMessage('');
    setWifiConnectionError('');
    try {
      const permissionGranted = await installedAppsModule.requestWifiPermissions();
      if (!permissionGranted) {
        throw new Error('Android Wi-Fi scanning permission was not granted. Allow the requested permission to continue.');
      }
      const result = await installedAppsModule.scanWifiNetworks();
      setWifiNetworks(result.networks);
      setWifiScanDetail(result.detail);
      await refreshWifiStatus();
    } catch (error) {
      setWifiScanError(error instanceof Error ? error.message : 'Unable to scan for Wi-Fi networks.');
    } finally {
      setWifiScanBusy(false);
    }
  };

  const requestWifiConnection = async () => {
    if (!installedAppsModule || !selectedWifiNetwork) return;
    setWifiConnectionBusy(true);
    setWifiConnectionMessage('');
    setWifiConnectionError('');
    try {
      const message = await installedAppsModule.suggestWifiNetwork(
        selectedWifiNetwork.ssid,
        wifiPassword,
        selectedWifiNetwork.security,
      );
      setWifiConnectionMessage(message);
      setWifiPassword('');
      await refreshWifiStatus();
    } catch (error) {
      setWifiConnectionError(error instanceof Error ? error.message : 'Unable to request this Wi-Fi connection.');
    } finally {
      setWifiConnectionBusy(false);
    }
  };

  const selectAdminSection = (section: AdminSection) => {
    setAdminSection(section);
    if (section === 'wifi') void refreshWifiStatus();
  };

  const refreshDeviceOwnerControls = async () => {
    if (!installedAppsModule) {
      setDeviceOwnerControls(null);
      setDeviceOwnerControlsError('Device-owner controls are available in the standalone Android app.');
      return;
    }
    try {
      const controls = await installedAppsModule.getDeviceOwnerControls();
      setDeviceOwnerControls(controls);
      setDeviceOwnerControlsError('');
    } catch (error) {
      setDeviceOwnerControlsError(
        error instanceof Error ? error.message : 'Unable to read device-owner controls.',
      );
    }
  };

  const updateDeviceOwnerControl = async (
    control: keyof DeviceOwnerControls,
    enabled: boolean,
  ) => {
    if (!installedAppsModule || !deviceOwnerControls) return;
    setDeviceOwnerControlBusy(true);
    setDeviceOwnerControlsError('');
    try {
      switch (control) {
        case 'defaultLauncher':
          await installedAppsModule.setDefaultLauncher(enabled);
          break;
        case 'kioskMode':
          await installedAppsModule.setDeviceKioskMode(
            enabled,
            visibleApps.map((app) => app.packageName),
          );
          break;
        case 'autoStartOnBoot':
          await installedAppsModule.setAutoStartOnBoot(enabled);
          break;
        case 'hideStatusBar':
        case 'hideNavigationBar':
        case 'disableKeyguard':
          await installedAppsModule.setDeviceSystemUiPolicy(
            control === 'hideStatusBar' ? enabled : deviceOwnerControls.hideStatusBar,
            control === 'hideNavigationBar' ? enabled : deviceOwnerControls.hideNavigationBar,
            control === 'disableKeyguard' ? enabled : deviceOwnerControls.disableKeyguard,
          );
          break;
        case 'settingsAppHidden':
          await installedAppsModule.setSettingsAppHidden(enabled);
          break;
        case 'cameraDisabled':
          await installedAppsModule.setCameraDisabled(enabled);
          break;
        case 'screenCaptureDisabled':
          await installedAppsModule.setScreenCaptureDisabled(enabled);
          break;
      }
      setDeviceOwnerControls((current) => current ? { ...current, [control]: enabled } : current);
    } catch (error) {
      setDeviceOwnerControlsError(
        error instanceof Error ? error.message : `Unable to change ${control}.`,
      );
      await refreshDeviceOwnerControls();
    } finally {
      setDeviceOwnerControlBusy(false);
    }
  };

  const requestExitKiosk = () => {
    Alert.alert(
      'Exit kiosk mode?',
      'This stops Lock Task, restores the Android status and navigation bars, unhides Settings, and clears kiosk restrictions. Loop Rental will remain provisioned as Device Owner. You will need to authenticate with the owner password.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Continue',
          style: 'destructive',
          onPress: () => {
            ownerAuthReturnScreen.current = screen;
            setPendingOwnerAction('exitKiosk');
            setOwnerAuthError('');
            setOwnerPassword('');
            setScreen('ownerAuth');
          },
        },
      ],
    );
  };

  const requestCoinSlotPermissions = async () => {
    if (!installedAppsModule) return;
    setDeviceOwnerControlsError('');
    try {
      const result = await installedAppsModule.grantRequiredRuntimePermissions();
      const deniedPermissions = result
        .filter((permission) => !permission.granted)
        .map((permission) => permission.permission);
      if (deniedPermissions.length > 0) {
        throw new Error(`Android did not grant: ${deniedPermissions.join(', ')}.`);
      }
      setDeviceOwnerControlsError('All required Bluetooth permissions were granted by Android Device Owner.');
    } catch (error) {
      setDeviceOwnerControlsError(
        error instanceof Error ? error.message : 'Unable to request coin-slot Bluetooth permission.',
      );
    }
  };

  useEffect(() => {
    screenRef.current = screen;
  }, [screen]);

  useEffect(() => {
    if (screen !== 'admin' || adminSection !== 'device') return;
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void refreshTimerOverlayPermission();
    });
    return () => subscription.remove();
  }, [screen, adminSection, refreshTimerOverlayPermission]);

  useEffect(() => {
    if (deviceOwnerKioskEnabled !== undefined) {
      kioskLockStarted.current = deviceOwnerKioskEnabled;
    }
  }, [deviceOwnerKioskEnabled]);

  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => (
      kioskLockStarted.current
    ));
    return () => subscription.remove();
  }, []);

  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);

  useEffect(() => {
    if ((screen === 'attract' || screen === 'welcome') && settings.attractVideoUri) {
      attractVideoPlayer.play();
      return;
    }
    attractVideoPlayer.pause();
  }, [attractVideoPlayer, screen, settings.attractVideoUri]);

  useEffect(() => {
    if (
      !installedAppsModule ||
      (screen !== 'welcome' && screen !== 'attract')
    ) return;

    let active = true;
    let checking = false;
    const checkForUpdate = async () => {
      if (
        !active ||
        AppState.currentState !== 'active' ||
        (screenRef.current !== 'welcome' && screenRef.current !== 'attract') ||
        checking ||
        updateOperationBusy.current
      ) return;
      checking = true;
      let ownsUpdateOperation = false;
      try {
        let prepared = await installedAppsModule.getPreparedAppUpdate();
        if (!prepared.available) {
          const lastCheckedKey = AUTO_UPDATE_CHECKED_AT_KEY;
          const lastCheckedValue = await AsyncStorage.getItem(lastCheckedKey);
          const lastCheckedAt = lastCheckedValue ? Number(lastCheckedValue) : 0;
          if (Number.isFinite(lastCheckedAt) && Date.now() - lastCheckedAt < AUTO_UPDATE_INTERVAL_MS) {
            return;
          }
          if (
            !active ||
            (screenRef.current !== 'welcome' && screenRef.current !== 'attract') ||
            AppState.currentState !== 'active'
          ) return;
          updateOperationBusy.current = true;
          ownsUpdateOperation = true;
          setUpdateBusy(true);
          prepared = await installedAppsModule.prepareAppUpdate(APP_UPDATE_APK_URL);
          await AsyncStorage.setItem(lastCheckedKey, String(Date.now()));
        }
        if (active) {
          setUpdateMessage(`Automatic update check: ${prepared.message}`);
          if (prepared.available) {
            const dismissalKey =
              `${DISMISSED_UPDATE_VERSION_KEY}:${prepared.versionCode}`;
            const dismissed = await AsyncStorage.getItem(dismissalKey);
            if (active) {
              setAvailableAppUpdate(dismissed ? null : {
                version: prepared.version,
                versionCode: prepared.versionCode,
              });
            }
          } else {
            setAvailableAppUpdate(null);
          }
        }
      } catch (error) {
        if (active) {
          setUpdateMessage(
            `Automatic update check failed: ${error instanceof Error ? error.message : 'Unable to check for an update.'}`,
          );
        }
      } finally {
        checking = false;
        if (ownsUpdateOperation) {
          updateOperationBusy.current = false;
          setUpdateBusy(false);
        }
      }
    };

    void checkForUpdate();
    const interval = setInterval(() => void checkForUpdate(), AUTO_UPDATE_INTERVAL_MS);
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void checkForUpdate();
    });
    return () => {
      active = false;
      clearInterval(interval);
      subscription.remove();
    };
  }, [screen]);

  useEffect(() => {
    if (screen !== 'welcome' && screen !== 'attract' && screen !== 'payment') {
      paymentStartedAtRef.current = null;
    }
    if (
      (screen !== 'welcome' && screen !== 'attract') ||
      !deviceOwnerEnabled ||
      settings.testingMode ||
      !coinSlotConnected ||
      visibleApps.length === 0 ||
      !installedAppsModule
    ) return;
    if (paymentStartedAtRef.current === null) {
      paymentStartedAtRef.current = Date.now();
    }
    installedAppsModule.setCoinAcceptorArmed(true).catch((error: unknown) => {
      setCoinSlotState('error');
      setCoinSlotDetail(error instanceof Error ? error.message : 'Unable to arm the coin acceptor on the welcome screen.');
    });
  }, [
    coinSlotConnected,
    deviceOwnerEnabled,
    screen,
    settings.testingMode,
    visibleApps.length,
  ]);

  useEffect(() => {
    if (
      screen !== 'rental' ||
      !deviceOwnerEnabled ||
      settings.testingMode ||
      !installedAppsModule
    ) return;
    installedAppsModule.startKioskMode(visibleApps.map((app) => app.packageName))
      .then(() => {
        kioskLockStarted.current = true;
      })
      .catch((error: unknown) => {
        setSessionError(error instanceof Error ? error.message : 'Unable to restore secure kiosk mode.');
      });
  }, [screen, deviceOwnerEnabled, settings.testingMode, visibleApps]);

  useEffect(() => {
    if (!installedAppsModule) return;
    let active = true;
    installedAppsModule.getActivationDeviceId()
      .then(async (deviceId) => {
        if (!active) return;
        setActivationDeviceId(deviceId);
        const savedCode = await installedAppsModule.getStoredActivationCode();
        if (!active) return;
        if (savedCode && verifyActivationCode(deviceId, savedCode)) {
          setLicenseActive(true);
        } else if (savedCode) {
          setActivationError('The saved activation does not match this device. Contact the app owner for a new code.');
        }
      })
      .catch((error: unknown) => {
        if (active) {
          setActivationError(
            error instanceof Error ? error.message : 'Unable to read this device’s activation ID.',
          );
        }
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!licenseActive) return;
    let active = true;
    if (!installedAppsModule) {
      return () => {
        active = false;
        if (logoTapTimer.current) clearTimeout(logoTapTimer.current);
      };
    }
    installedAppsModule.hasOwnerPassword()
      .then(async (registered) => {
        if (!active) return;
        if (!registered) {
          setScreen('ownerSetup');
          return;
        }
        const storedDeadline = await AsyncStorage.getItem(RENTAL_ENDS_AT_KEY);
        if (!active) return;
        if (storedDeadline !== null) {
          const deadline = Number(storedDeadline);
          if (!Number.isSafeInteger(deadline) || deadline <= 0) {
            throw new Error('Saved rental session is invalid. Clear kiosk app data or contact the owner.');
          }
          if (deadline > Date.now()) {
            setRentalEndsAt(deadline);
            setSecondsRemaining(Math.ceil((deadline - Date.now()) / 1000));
            setScreen('rental');
            return;
          }
          await AsyncStorage.removeItem(RENTAL_ENDS_AT_KEY);
          if (!active) return;
          setScreen('attract');
          return;
        }
        setScreen('attract');
      })
      .catch((error: unknown) => {
        if (!active) return;
        setOwnerAuthError(error instanceof Error ? error.message : 'Unable to check owner registration.');
        setScreen('ownerUnavailable');
      });
    AsyncStorage.getItem(SETTINGS_KEY)
      .then(async (stored) => {
        if (!stored || !active) return;
        const parsed: unknown = JSON.parse(stored);
        if (!parsed || typeof parsed !== 'object') {
          throw new Error('Saved kiosk settings are invalid.');
        }
        const candidate = parsed as Partial<KioskSettings> & {
          durationMinutes?: number;
          pricePhp?: number;
          rates?: { durationMinutes: number; pricePhp: number }[];
        };
        const restoredCoinTimeRates = Array.isArray(candidate.coinTimeRates)
          ? candidate.coinTimeRates
          : Array.isArray(candidate.rates)
            ? candidate.rates.map((rate) => ({
              coinValuePhp: rate.pricePhp,
              minutes: rate.durationMinutes,
            }))
            : typeof candidate.durationMinutes === 'number' && typeof candidate.pricePhp === 'number'
              ? [{ coinValuePhp: candidate.pricePhp, minutes: candidate.durationMinutes }]
              : null;
        if (
          !restoredCoinTimeRates ||
          restoredCoinTimeRates.length < 1 ||
          !restoredCoinTimeRates.every((rate) =>
            rate &&
            Number.isInteger(rate.coinValuePhp) &&
            rate.coinValuePhp >= 1 &&
            rate.coinValuePhp <= 50000 &&
            Number.isInteger(rate.minutes) &&
            rate.minutes >= 1 &&
            rate.minutes <= 1440,
          ) ||
          !Array.isArray(candidate.enabledAppPackageNames) ||
          !candidate.enabledAppPackageNames.every((name) => typeof name === 'string') ||
          (candidate.chargeStartPercent !== undefined &&
            (!Number.isInteger(candidate.chargeStartPercent) ||
              candidate.chargeStartPercent < 0 ||
              candidate.chargeStartPercent > 99)) ||
          (candidate.chargeStopPercent !== undefined &&
            (!Number.isInteger(candidate.chargeStopPercent) ||
              candidate.chargeStopPercent < 1 ||
              candidate.chargeStopPercent > 100)) ||
          (candidate.attractVideoUri !== undefined &&
            candidate.attractVideoUri !== null &&
            typeof candidate.attractVideoUri !== 'string') ||
          (candidate.attractLogoUri !== undefined &&
            candidate.attractLogoUri !== null &&
            typeof candidate.attractLogoUri !== 'string') ||
          (candidate.displayName !== undefined &&
            (typeof candidate.displayName !== 'string' ||
              candidate.displayName.trim().length < 1 ||
              candidate.displayName.trim().length > 40)) ||
          (candidate.testingMode !== undefined && typeof candidate.testingMode !== 'boolean')
        ) {
          throw new Error('Saved kiosk settings are invalid.');
        }
        const coinValues = restoredCoinTimeRates.map((rate) => rate.coinValuePhp);
        if (new Set(coinValues).size !== coinValues.length) {
          throw new Error('Saved coin time rates contain duplicate coin values.');
        }
        const chargeStartPercent = candidate.chargeStartPercent ?? DEFAULT_SETTINGS.chargeStartPercent;
        const chargeStopPercent = candidate.chargeStopPercent ?? DEFAULT_SETTINGS.chargeStopPercent;
        if (chargeStartPercent >= chargeStopPercent) {
          throw new Error('Saved charge start percentage must be lower than the stop percentage.');
        }
        const restoredSettings: KioskSettings = {
          coinTimeRates: restoredCoinTimeRates,
          enabledAppPackageNames: candidate.enabledAppPackageNames,
          chargeStartPercent,
          chargeStopPercent,
          testingMode: candidate.testingMode ?? false,
          attractVideoUri: candidate.attractVideoUri ?? null,
          attractLogoUri: candidate.attractLogoUri && new File(candidate.attractLogoUri).exists
            ? candidate.attractLogoUri
            : null,
          displayName: candidate.displayName?.trim() || DEFAULT_SETTINGS.displayName,
        };
        await installedAppsModule?.setSmartChargingThresholds(
          restoredSettings.chargeStartPercent,
          restoredSettings.chargeStopPercent,
        );
        setSettings(restoredSettings);
        setDraftSettings(restoredSettings);
      })
      .catch((error: unknown) => {
        if (active) {
          setSettingsError(error instanceof Error ? error.message : 'Unable to load kiosk settings.');
        }
      });
    return () => {
      active = false;
      if (logoTapTimer.current) clearTimeout(logoTapTimer.current);
    };
  }, [licenseActive]);

  useEffect(() => {
    if (!installedAppsModule || !licenseActive) return;
    let active = true;
    installedAppsModule.getInstalledApps()
      .then((apps) => {
        if (!active) return;
        setInstalledApps(apps);
        setAppsStatus('ready');
      })
      .catch((error: unknown) => {
        if (!active) return;
        setAppsStatus('error');
        setAppsError(error instanceof Error ? error.message : 'Unable to scan installed apps.');
      });
    return () => {
      active = false;
    };
  }, [licenseActive]);

  useEffect(() => {
    if (!installedAppsModule || !licenseActive) return;
    let active = true;
    installedAppsModule.isDeviceOwner()
      .then((enabled) => {
        if (active) {
          setDeviceOwnerEnabled(enabled);
          setDeviceOwnerCheckComplete(true);
        }
      })
      .catch((error: unknown) => {
        if (active) {
          setDeviceOwnerCheckComplete(true);
          setSessionError(error instanceof Error ? error.message : 'Unable to check Android kiosk management.');
        }
      });
    return () => {
      active = false;
    };
  }, [licenseActive]);

  useEffect(() => {
    if (!installedAppsModule || !licenseActive) return;
    let active = true;
    let busy = false;
    const refreshCoinSlot = async (shouldConnect: boolean) => {
      if (busy) return;
      busy = true;
      try {
        if (shouldConnect) {
          await installedAppsModule.connectCoinSlot();
        }
        const [status, events] = await Promise.all([
          installedAppsModule.getCoinSlotState(),
          installedAppsModule.readCoinEvents(),
        ]);
        if (!active) return;
        setCoinSlotState(status.state);
        setCoinSlotDetail(status.detail);
        if (events.length > 0) {
          const validEvents = events.filter((event) =>
            Number.isInteger(event.pulses) &&
            event.pulses > 0 &&
            Number.isInteger(event.valuePhp) &&
            event.valuePhp >= 0,
          );
          const creditableEvents = validEvents.filter((event) =>
            event.accepted &&
            event.valuePhp > 0 &&
            paymentStartedAtRef.current !== null &&
            event.receivedAtMs >= paymentStartedAtRef.current,
          );
          const credit = creditableEvents.reduce((total, event) => total + event.valuePhp, 0);
          const lastEvent = validEvents[validEvents.length - 1];
          if (lastEvent) {
            if (!lastEvent.accepted) {
              setCoinEventMessage(
                `${lastEvent.pulses} pulse(s) detected (${lastEvent.raw}), but this pulse count is not mapped to a coin value. Check COIN_MAPPINGS in the ESP32 sketch.`,
              );
            } else if (creditableEvents.includes(lastEvent)) {
              const rate = settingsRef.current.coinTimeRates.find(
                (coinRate) => coinRate.coinValuePhp === lastEvent.valuePhp,
              );
              const addedSeconds = secondsForCoinValue(
                lastEvent.valuePhp,
                settingsRef.current.coinTimeRates,
              );
              setCoinEventMessage(
                `Detected ${formatMoney(lastEvent.valuePhp)} (${lastEvent.pulses} pulse(s)); +${formatDurationSeconds(addedSeconds)} added${rate ? '.' : ' using a configured rate proportionally.'}`,
              );
            } else {
              setCoinEventMessage(
                `${lastEvent.raw} was received, but it arrived outside an active payment and was not credited.`,
              );
            }
          }
          if (
            credit > 0 &&
            (screenRef.current === 'payment' ||
              screenRef.current === 'welcome' ||
              screenRef.current === 'attract')
          ) {
            setCoinTotal((current) => current + credit);
            const earnedSeconds = creditableEvents.reduce((total, event) => {
              return total + secondsForCoinValue(
                event.valuePhp,
                settingsRef.current.coinTimeRates,
              );
            }, 0);
            if (earnedSeconds > 0) setCoinTimeSeconds((current) => current + earnedSeconds);
            if (screenRef.current === 'welcome' || screenRef.current === 'attract') {
              setSessionError('');
              setScreen('payment');
            }
          }
        }
      } catch (error) {
        if (!active) return;
        setCoinSlotState('error');
        setCoinSlotDetail(error instanceof Error ? error.message : 'Unable to connect to the coin slot.');
      } finally {
        busy = false;
      }
    };
    void refreshCoinSlot(true);
    const pollTimer = setInterval(() => {
      if (AppState.currentState === 'active') void refreshCoinSlot(false);
    }, 1000);
    const appStateSubscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void refreshCoinSlot(true);
    });
    return () => {
      active = false;
      clearInterval(pollTimer);
      appStateSubscription.remove();
    };
  }, [licenseActive]);

  useEffect(() => {
    if (screen !== 'rental' || rentalEndsAt === null) return;
    if (rentalEndsAt > Date.now()) {
      void ensureRentalTimerOverlay(rentalEndsAt).catch((error: unknown) => {
        setSessionError(
          error instanceof Error ? error.message : 'Unable to restore the floating rental timer.',
        );
      });
    }
    const updateRemainingTime = () => {
      const remaining = Math.max(0, Math.ceil((rentalEndsAt - Date.now()) / 1000));
      setSecondsRemaining(remaining);
      if (remaining === 0) {
        setRentalEndsAt(null);
        setScreen('attract');
        AsyncStorage.removeItem(RENTAL_ENDS_AT_KEY).catch((error: unknown) => {
          setSessionError(error instanceof Error ? error.message : 'Unable to clear the expired rental session.');
        });
        void stopRentalTimerOverlay().catch((error: unknown) => {
          setSessionError(
            error instanceof Error ? error.message : 'Unable to stop the expired rental timer.',
          );
        });
      }
    };
    updateRemainingTime();
    const timer = setInterval(updateRemainingTime, 1000);
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') updateRemainingTime();
    });
    return () => {
      clearInterval(timer);
      subscription.remove();
    };
  }, [screen, rentalEndsAt]);

  const handleLogoTap = () => {
    if (!licenseActive || screen !== 'welcome') return;
    logoTapCount.current += 1;
    setAdminTapProgress(logoTapCount.current);
    if (logoTapCount.current >= 5) {
      logoTapCount.current = 0;
      setAdminTapProgress(0);
      if (logoTapTimer.current) clearTimeout(logoTapTimer.current);
      logoTapTimer.current = null;
      setOwnerAuthError('');
      setOwnerPassword('');
      setPendingOwnerAction('admin');
      ownerAuthReturnScreen.current = screen;
      if (installedAppsModule && coinSlotConnected) {
        installedAppsModule.setCoinAcceptorArmed(false).catch((error: unknown) => {
          setCoinSlotState('error');
          setCoinSlotDetail(error instanceof Error ? error.message : 'Unable to disarm the coin acceptor before owner access.');
        });
      }
      setScreen('ownerAuth');
      return;
    }
    if (!logoTapTimer.current) {
      logoTapTimer.current = setTimeout(() => {
        logoTapCount.current = 0;
        logoTapTimer.current = null;
        setAdminTapProgress(0);
      }, 6000);
    }
  };

  const openAdmin = () => {
    setDraftSettings(settings);
    setSettingsError('');
    setScreen('admin');
    if (adminSection === 'wifi') void refreshWifiStatus();
    void refreshInstalledApps();
    void refreshDeviceDiagnostics();
    void refreshDeviceOwnerControls();
    void refreshTimerOverlayPermission();
  };

  const startRentalPayment = () => {
    if (!deviceOwnerEnabled && !settings.testingMode) {
      setSessionError('Rentals are paused. This phone must be provisioned as the Android device owner before it can securely lock into kiosk mode.');
      return;
    }
    setCoinTotal(0);
    setCoinTimeSeconds(0);
    setCoinEventMessage('');
    paymentStartedAtRef.current = Date.now();
    setSessionError('');
    setScreen('payment');
  };

  const acceptCoin = (value: number) => {
    if (
      screen !== 'payment' ||
      !settings.coinTimeRates.some((rate) => rate.coinValuePhp === value)
    ) return;
    setCoinTotal((current) => current + value);
    const addedSeconds = secondsForCoinValue(value, settings.coinTimeRates);
    if (addedSeconds > 0) setCoinTimeSeconds((current) => current + addedSeconds);
  };

  const startRental = async () => {
    if (!canStartRental) return;
    if (!deviceOwnerEnabled && !settings.testingMode) {
      setSessionError('Rental time is shown, but access cannot start until this phone is provisioned as the Android device owner.');
      return;
    }
    if (installedAppsModule) {
      try {
        const overlayAllowed = await installedAppsModule.canDrawRentalTimerOverlay();
        setTimerOverlayAllowed(overlayAllowed);
        if (!overlayAllowed) {
          setSessionError('Enable “Display over other apps” in Admin → Device controls before starting a rental. The floating timer and automatic return depend on this permission.');
          await installedAppsModule.requestRentalTimerOverlayPermission();
          return;
        }
      } catch (error) {
        setSessionError(
          error instanceof Error ? error.message : 'Unable to verify floating timer permission.',
        );
        return;
      }
    }
    if (!settings.testingMode && installedAppsModule && coinSlotConnected) {
      try {
        await installedAppsModule.setCoinAcceptorArmed(false);
      } catch (error) {
        setSessionError(error instanceof Error ? error.message : 'Unable to disarm the coin acceptor.');
        return;
      }
    }
    const durationSeconds = coinTimeSeconds;
    const deadline = Date.now() + durationSeconds * 1000;
    setSessionError('');
    try {
      if (settings.testingMode) {
        kioskLockStarted.current = false;
      } else if (!installedAppsModule) {
        throw new Error('True kiosk mode is only available in the standalone Android app.');
      } else {
        await installedAppsModule.startKioskMode(
          visibleApps.map((app) => app.packageName),
        );
        kioskLockStarted.current = true;
      }
      await AsyncStorage.setItem(RENTAL_ENDS_AT_KEY, String(deadline));
      await ensureRentalTimerOverlay(deadline);
    } catch (error) {
      let failureMessage = error instanceof Error ? error.message : 'Unable to start the rental timer.';
      try {
        await AsyncStorage.removeItem(RENTAL_ENDS_AT_KEY);
      } catch (storageError) {
        failureMessage += ` ${storageError instanceof Error ? storageError.message : 'Unable to clear the saved rental deadline.'}`;
      }
      try {
        await stopRentalTimerOverlay();
      } catch (stopTimerError) {
        failureMessage += ` ${stopTimerError instanceof Error ? stopTimerError.message : 'Unable to stop the floating timer.'}`;
      }
      if (installedAppsModule && kioskLockStarted.current) {
        try {
          await installedAppsModule.stopKioskMode();
          kioskLockStarted.current = false;
        } catch (stopError) {
          setSessionError(`${failureMessage} ${stopError instanceof Error ? stopError.message : 'Unable to leave kiosk mode.'}`);
          return;
        }
      }
      setSessionError(failureMessage);
      return;
    }
    setSecondsRemaining(durationSeconds);
    paymentStartedAtRef.current = null;
    setRentalEndsAt(deadline);
    setAppLaunchError('');
    setScreen('rental');
  };

  const resetKiosk = async () => {
    setSessionError('');
    if (!settings.testingMode && installedAppsModule && coinSlotConnected) {
      try {
        await installedAppsModule.setCoinAcceptorArmed(false);
      } catch (error) {
        setSessionError(error instanceof Error ? error.message : 'Unable to disarm the coin acceptor.');
        return;
      }
    }
    try {
      await AsyncStorage.removeItem(RENTAL_ENDS_AT_KEY);
      await stopRentalTimerOverlay();
    } catch (error) {
      setSessionError(error instanceof Error ? error.message : 'Unable to clear the rental session and timer.');
      return;
    }
    setCoinTotal(0);
    setSecondsRemaining(0);
    setRentalEndsAt(null);
    setAppLaunchError('');
    setScreen('attract');
  };

  const cancelPayment = async () => {
    if (!settings.testingMode && installedAppsModule && coinSlotConnected) {
      try {
        await installedAppsModule.setCoinAcceptorArmed(false);
      } catch (error) {
        setSessionError(error instanceof Error ? error.message : 'Unable to disarm the coin acceptor.');
        return;
      }
    }
    paymentStartedAtRef.current = null;
    setCoinTotal(0);
    setCoinTimeSeconds(0);
    setScreen('attract');
  };

  const handleOwnerPasswordSetup = async () => {
    if (!installedAppsModule) {
      setOwnerAuthError('Owner password setup is only available in the Android kiosk app.');
      return;
    }
    if (ownerPassword.length < 8 || ownerPassword.length > 128) {
      setOwnerAuthError('Use a password between 8 and 128 characters.');
      return;
    }
    if (ownerPassword !== ownerPasswordConfirmation) {
      setOwnerAuthError('The passwords do not match.');
      return;
    }
    setOwnerAuthBusy(true);
    setOwnerAuthError('');
    try {
      await installedAppsModule.registerOwnerPassword(ownerPassword);
      setOwnerPassword('');
      setOwnerPasswordConfirmation('');
      setScreen('attract');
    } catch (error) {
      setOwnerAuthError(error instanceof Error ? error.message : 'Unable to register the owner password.');
    } finally {
      setOwnerAuthBusy(false);
    }
  };

  const handleOwnerAuthentication = async () => {
    if (!installedAppsModule) return;
    setOwnerAuthBusy(true);
    setOwnerAuthError('');
    try {
      const authenticated = await installedAppsModule.verifyOwnerPassword(ownerPassword);
      if (!authenticated) {
        setOwnerAuthError('Incorrect owner password.');
        return;
      }
      setOwnerPassword('');
      if (pendingOwnerAction === 'exitKiosk') {
        if (coinSlotConnected) {
          await installedAppsModule.setCoinAcceptorArmed(false);
        }
        await stopRentalTimerOverlay();
        await installedAppsModule.exitDeviceKiosk();
        kioskLockStarted.current = false;
        await AsyncStorage.removeItem(RENTAL_ENDS_AT_KEY);
        setCoinTotal(0);
        setCoinTimeSeconds(0);
        setSecondsRemaining(0);
        setRentalEndsAt(null);
        setAppLaunchError('');
        setPendingOwnerAction('admin');
        setScreen('attract');
      } else {
        openAdmin();
      }
    } catch (error) {
      setOwnerAuthError(error instanceof Error ? error.message : 'Unable to verify the owner password.');
    } finally {
      setOwnerAuthBusy(false);
    }
  };

  const launchRentalApp = async (app: InstalledApp) => {
    if (screen !== 'rental' || !installedAppsModule) return;
    setAppLaunchError('');
    try {
      await installedAppsModule.launchApp(app.packageName);
    } catch (error) {
      setAppLaunchError(error instanceof Error ? error.message : `Unable to open ${app.name}.`);
    }
  };

  const toggleApp = (packageName: string) => {
    setDraftSettings((current) => {
      const enabled = current.enabledAppPackageNames.includes(packageName);
      return {
        ...current,
        enabledAppPackageNames: enabled
          ? current.enabledAppPackageNames.filter((item) => item !== packageName)
          : [...current.enabledAppPackageNames, packageName],
      };
    });
  };

  const updateCoinTimeRate = (index: number, field: keyof CoinTimeRate, text: string) => {
    const parsed = Number.parseInt(text, 10);
    setDraftSettings((current) => ({
      ...current,
      coinTimeRates: current.coinTimeRates.map((rate, rateIndex) =>
        rateIndex === index
          ? { ...rate, [field]: Number.isNaN(parsed) ? 0 : parsed }
          : rate,
      ),
    }));
  };

  const addCoinTimeRate = () => {
    setDraftSettings((current) => ({
      ...current,
      coinTimeRates: [...current.coinTimeRates, { coinValuePhp: 1, minutes: 1 }],
    }));
    setSettingsError('');
  };

  const removeCoinTimeRate = (index: number) => {
    setDraftSettings((current) => ({
      ...current,
      coinTimeRates: current.coinTimeRates.filter((_, rateIndex) => rateIndex !== index),
    }));
    setSettingsError('');
  };

  const chooseAttractVideo = async () => {
    setWallpaperBusy(true);
    setWallpaperMessage('');
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: 'video/*',
        copyToCacheDirectory: true,
      });
      if (result.canceled) return;
      const asset = result.assets[0];
      if (!asset) {
        throw new Error('No video was selected.');
      }
      if (asset.size !== undefined && asset.size > 100 * 1024 * 1024) {
        throw new Error('Choose a video smaller than 100 MB for reliable kiosk playback.');
      }
      const source = new File(asset.uri);
      if (!source.exists) {
        throw new Error('The selected video could not be read. Please choose it again.');
      }
      const extension = source.extension.toLowerCase();
      const safeExtension = /^\.[a-z0-9]{1,8}$/.test(extension) ? extension : '.mp4';
      const destination = new File(
        Paths.document,
        `loop-attract-wallpaper-${Date.now()}${safeExtension}`,
      );
      await source.copy(destination);
      setDraftSettings((current) => ({
        ...current,
        attractVideoUri: destination.uri,
      }));
      setWallpaperMessage(`${asset.name} is ready. Save kiosk settings to use it on the welcome screen.`);
    } catch (error) {
      setWallpaperMessage(error instanceof Error ? error.message : 'Unable to save the selected wallpaper video.');
    } finally {
      setWallpaperBusy(false);
    }
  };

  const chooseAttractLogo = async () => {
    setLogoBusy(true);
    setLogoMessage('');
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: ['image/png', 'image/jpeg', 'image/webp'],
        copyToCacheDirectory: true,
      });
      if (result.canceled) return;
      const asset = result.assets[0];
      if (!asset) throw new Error('No image was selected.');
      if (asset.size !== undefined && asset.size > MAX_ATTRACT_LOGO_BYTES) {
        throw new Error('Choose an image smaller than 5 MB.');
      }
      const source = new File(asset.uri);
      if (!source.exists) throw new Error('The selected image could not be read. Please choose it again.');
      const extension = source.extension.toLowerCase();
      const safeExtension = /^\.(png|jpe?g|webp)$/.test(extension) ? extension : '';
      const allowedMimeTypes = ['image/png', 'image/jpeg', 'image/webp'];
      if (!safeExtension || (asset.mimeType && !allowedMimeTypes.includes(asset.mimeType.toLowerCase()))) {
        throw new Error('Choose a PNG, JPEG, or WebP image.');
      }
      const destination = new File(Paths.document, `loop-attract-logo-${Date.now()}${safeExtension}`);
      await source.copy(destination);
      setDraftSettings((current) => ({ ...current, attractLogoUri: destination.uri }));
      setLogoMessage(`${asset.name} is ready. Save kiosk settings to use it.`);
    } catch (error) {
      setLogoMessage(error instanceof Error ? error.message : 'Unable to save the selected logo.');
    } finally {
      setLogoBusy(false);
    }
  };

  const checkForAppUpdate = async () => {
    if (!installedAppsModule) {
      setUpdateMessage('In-app updates are available in the standalone Android app.');
      return;
    }
    if (updateOperationBusy.current) return;
    updateOperationBusy.current = true;
    setUpdateBusy(true);
    setUpdateMessage('');
    try {
      let prepared = await installedAppsModule.getPreparedAppUpdate();
      if (!prepared.available) {
        prepared = await installedAppsModule.prepareAppUpdate(APP_UPDATE_APK_URL);
      }
      setUpdateMessage(prepared.message);
      setAvailableAppUpdate(prepared.available ? {
        version: prepared.version,
        versionCode: prepared.versionCode,
      } : null);
    } catch (error) {
      setUpdateMessage(error instanceof Error ? error.message : 'Unable to check for an update.');
    } finally {
      updateOperationBusy.current = false;
      setUpdateBusy(false);
    }
  };

  const openPreparedAppUpdate = async () => {
    if (!installedAppsModule || updateOperationBusy.current) return;
    updateOperationBusy.current = true;
    setUpdateBusy(true);
    setUpdateMessage('');
    try {
      setUpdateMessage(await installedAppsModule.openPreparedAppUpdate());
    } catch (error) {
      setUpdateMessage(error instanceof Error ? error.message : 'Unable to open the verified update.');
    } finally {
      updateOperationBusy.current = false;
      setUpdateBusy(false);
    }
  };

  const dismissAvailableAppUpdate = async () => {
    if (!availableAppUpdate) return;
    const dismissalKey = `${DISMISSED_UPDATE_VERSION_KEY}:${availableAppUpdate.versionCode}`;
    try {
      await AsyncStorage.setItem(dismissalKey, 'dismissed');
      setAvailableAppUpdate(null);
    } catch (error) {
      setUpdateMessage(
        error instanceof Error ? error.message : 'Unable to remember that this update was dismissed.',
      );
    }
  };

  const saveSettings = async () => {
    if (
      draftSettings.coinTimeRates.length < 1 ||
      !draftSettings.coinTimeRates.every((rate) =>
        Number.isInteger(rate.coinValuePhp) &&
        rate.coinValuePhp >= 1 &&
        rate.coinValuePhp <= 50000 &&
        Number.isInteger(rate.minutes) &&
        rate.minutes >= 1 &&
        rate.minutes <= 1440,
      )
    ) {
      setSettingsError('Add one or more valid coin values. Coin value must be ₱1–₱50,000 and time 1–1,440 minutes.');
      return;
    }
    const rateKeys = draftSettings.coinTimeRates.map((rate) => rate.coinValuePhp);
    if (new Set(rateKeys).size !== rateKeys.length) {
      setSettingsError('Each coin value can only have one time value.');
      return;
    }
    if (!draftSettings.displayName.trim() || draftSettings.displayName.trim().length > 40) {
      setSettingsError('Enter a kiosk display name between 1 and 40 characters.');
      return;
    }
    if (
      !Number.isInteger(draftSettings.chargeStartPercent) ||
      draftSettings.chargeStartPercent < 0 ||
      draftSettings.chargeStartPercent > 99 ||
      !Number.isInteger(draftSettings.chargeStopPercent) ||
      draftSettings.chargeStopPercent < 1 ||
      draftSettings.chargeStopPercent > 100 ||
      draftSettings.chargeStartPercent >= draftSettings.chargeStopPercent
    ) {
      setSettingsError('Set valid charging thresholds: start 0–99%, stop 1–100%, and start must be lower than stop.');
      return;
    }
    if (!installedApps.some((app) =>
      draftSettings.enabledAppPackageNames.includes(app.packageName),
    )) {
      setSettingsError('Enable at least one installed app before saving.');
      return;
    }
    try {
      const enabledPackageNames = draftSettings.enabledAppPackageNames.filter((name) =>
        installedApps.some((app) => app.packageName === name),
      );
      const savedSettings = {
        ...draftSettings,
        displayName: draftSettings.displayName.trim(),
        enabledAppPackageNames: enabledPackageNames,
      };
      if (installedAppsModule) {
        await installedAppsModule.setSmartChargingThresholds(
          savedSettings.chargeStartPercent,
          savedSettings.chargeStopPercent,
        );
      }
      await AsyncStorage.setItem(SETTINGS_KEY, JSON.stringify(savedSettings));
      const previousAttractVideoUri = settings.attractVideoUri;
      const previousAttractLogoUri = settings.attractLogoUri;
      setSettings(savedSettings);
      setDraftSettings(savedSettings);
      setSettingsError('');
      setWallpaperMessage(
        savedSettings.attractVideoUri
          ? 'Kiosk settings and welcome-screen video saved.'
          : previousAttractVideoUri
            ? 'Welcome-screen video removed.'
            : '',
      );
      setLogoMessage(
        savedSettings.attractLogoUri
          ? 'Kiosk logo saved.'
          : previousAttractLogoUri
            ? 'Kiosk logo removed.'
            : '',
      );
      setScreen('attract');
      if (
        previousAttractVideoUri &&
        previousAttractVideoUri !== savedSettings.attractVideoUri
      ) {
        try {
          const previousVideo = new File(previousAttractVideoUri);
          if (previousVideo.exists) previousVideo.delete();
        } catch (error) {
          setWallpaperMessage(
            `Settings saved, but the previous wallpaper file could not be removed: ${error instanceof Error ? error.message : 'Unknown file cleanup error.'}`,
          );
        }
      }
      if (
        previousAttractLogoUri &&
        previousAttractLogoUri !== savedSettings.attractLogoUri
      ) {
        try {
          const previousLogo = new File(previousAttractLogoUri);
          if (previousLogo.exists) previousLogo.delete();
        } catch (error) {
          setLogoMessage(
            `Settings saved, but the previous logo file could not be removed: ${error instanceof Error ? error.message : 'Unknown file cleanup error.'}`,
          );
        }
      }
    } catch (error) {
      setSettingsError(error instanceof Error ? error.message : 'Unable to save kiosk settings.');
    }
  };

  const activateLicense = async () => {
    if (!installedAppsModule || !activationDeviceId) {
      setActivationError('This Android device could not provide its activation ID.');
      return;
    }
    const code = activationCode.replace(/\s/g, '');
    if (!verifyActivationCode(activationDeviceId, code)) {
      setActivationError('That activation code is invalid for this device. Check the code or contact the app owner.');
      return;
    }

    setActivationBusy(true);
    setActivationError('');
    try {
      await confirmLicenseActivation(activationDeviceId, code);
      await installedAppsModule.storeActivationCode(code);
      setActivationCode('');
      setLicenseActive(true);
    } catch (error) {
      setActivationError(error instanceof Error ? error.message : 'Unable to save the activation on this device.');
    } finally {
      setActivationBusy(false);
    }
  };

  const renderLicenseActivation = () => (
    <View style={styles.centerPage}>
      <Text style={styles.pageEyebrow}>DEVICE LICENSE</Text>
      <Text style={styles.pageTitle}>Activate Loop Rental</Text>
      <Text style={styles.pageDescription}>
        Enter the permanent device license issued by your distributor. Connect this phone to the internet for its first activation.
      </Text>
      <View style={styles.ownerPasswordCard}>
        <Text style={styles.adminHint}>DEVICE ID · PROVIDE THIS TO THE APP OWNER</Text>
        <Text selectable style={styles.activationDeviceId}>
          {activationDeviceId || 'Reading device ID…'}
        </Text>
        {!!activationError && (
          <Text accessibilityRole="alert" style={styles.settingsError}>{activationError}</Text>
        )}
        <TextInput
          accessibilityLabel="Loop Rental activation code"
          autoCapitalize="none"
          autoCorrect={false}
          editable={!activationBusy}
          multiline
          onChangeText={setActivationCode}
          placeholder="Paste activation code"
          style={[styles.ownerPasswordInput, styles.activationCodeInput]}
          value={activationCode}
        />
        <Pressable
          accessibilityRole="button"
          disabled={activationBusy || !activationDeviceId}
          onPress={() => void activateLicense()}
          style={[styles.primaryButton, (activationBusy || !activationDeviceId) && styles.disabledButton]}
        >
          <Text style={styles.primaryButtonText}>
            {activationBusy ? 'Activating…' : 'Activate device'}
          </Text>
        </Pressable>
      </View>
      <Text style={styles.ownerSecurityHint}>
        The signed code is checked locally and the first activation is recorded securely. The code is stored encrypted using Android Keystore; your phone can use the license offline after activation.
      </Text>
    </View>
  );

  const renderOwnerPasswordScreen = (setup: boolean) => (
    <View style={styles.centerPage}>
      <Text style={styles.pageEyebrow}>{setup ? 'FIRST-TIME OWNER SETUP' : 'OWNER VERIFICATION'}</Text>
      <Text style={styles.pageTitle}>
        {setup ? 'Register owner password' : pendingOwnerAction === 'exitKiosk' ? 'Confirm kiosk exit' : 'Admin access'}
      </Text>
      <Text style={styles.pageDescription}>
        {setup
          ? 'Create the password that protects kiosk settings. Store it somewhere safe.'
          : pendingOwnerAction === 'exitKiosk'
            ? 'Re-enter the owner password to unlock system controls and leave kiosk mode.'
            : 'Enter the owner password to open Admin settings.'}
      </Text>
      <View style={styles.ownerPasswordCard}>
        <TextInput
          accessibilityLabel={setup ? 'Create owner password' : 'Owner password'}
          autoCapitalize="none"
          autoComplete="off"
          onChangeText={setOwnerPassword}
          onSubmitEditing={() => {
            if (!setup) void handleOwnerAuthentication();
          }}
          placeholder={setup ? 'Create password (8–128 characters)' : 'Owner password'}
          secureTextEntry
          style={styles.ownerPasswordInput}
          value={ownerPassword}
        />
        {setup && (
          <TextInput
            accessibilityLabel="Confirm owner password"
            autoCapitalize="none"
            autoComplete="off"
            onChangeText={setOwnerPasswordConfirmation}
            onSubmitEditing={() => void handleOwnerPasswordSetup()}
            placeholder="Confirm password"
            secureTextEntry
            style={styles.ownerPasswordInput}
            value={ownerPasswordConfirmation}
          />
        )}
        {!!ownerAuthError && <Text accessibilityRole="alert" style={styles.settingsError}>{ownerAuthError}</Text>}
        <Pressable
          accessibilityRole="button"
          disabled={ownerAuthBusy}
          onPress={() => void (setup ? handleOwnerPasswordSetup() : handleOwnerAuthentication())}
          style={[styles.primaryButton, ownerAuthBusy && styles.disabledButton]}
        >
          <Text style={styles.primaryButtonText}>
            {ownerAuthBusy
              ? 'Please wait…'
              : setup
                ? 'Save owner password'
                : pendingOwnerAction === 'exitKiosk'
                  ? 'Authenticate and exit kiosk'
                  : 'Unlock Admin'}
          </Text>
        </Pressable>
      </View>
      {!setup && (
        <Pressable accessibilityRole="button" onPress={cancelOwnerAuthentication} style={styles.secondaryButton}>
          <Text style={styles.secondaryButtonText}>Cancel</Text>
        </Pressable>
      )}
      <Text style={styles.ownerSecurityHint}>
        The password verifier is stored encrypted with an Android Keystore key; the password itself is not saved.
      </Text>
    </View>
  );

  const renderOwnerUnavailable = () => (
    <View style={styles.centerPage}>
      <Text style={styles.pageEyebrow}>ANDROID KIOSK REQUIRED</Text>
      <Text style={styles.pageTitle}>Owner setup unavailable</Text>
      <Text style={styles.pageDescription}>
        {ownerAuthError || 'Build and install the standalone Android app to register and verify the owner password.'}
      </Text>
    </View>
  );

  const renderAttract = () => (
    <View style={styles.attractStartScreen}>
      {settings.attractVideoUri ? (
        <VideoView
          accessibilityLabel="Looping kiosk video"
          contentFit="cover"
          nativeControls={false}
          player={attractVideoPlayer}
          surfaceType="textureView"
          style={StyleSheet.absoluteFill}
        />
      ) : (
        <View pointerEvents="none" style={styles.attractStartFallback} />
      )}
      <Pressable
        accessibilityLabel="Tap to start"
        accessibilityRole="button"
        onPress={() => setScreen('welcome')}
        style={({ pressed }) => [
          styles.attractStartTapTarget,
          pressed && styles.attractStartPressed,
        ]}
      >
        <Text style={styles.attractStartText}>TAP TO START</Text>
      </Pressable>
      {availableAppUpdate && (
        <View accessibilityLiveRegion="polite" style={styles.updateNotice}>
          <View style={styles.updateNoticeCopy}>
            <Text style={styles.updateNoticeTitle}>UPDATE AVAILABLE</Text>
            <Text style={styles.updateNoticeDescription}>
              Version {availableAppUpdate.version} (build {availableAppUpdate.versionCode}) is ready.
            </Text>
          </View>
          <View style={styles.updateNoticeActions}>
            <Pressable
              accessibilityRole="button"
              disabled={updateBusy}
              onPress={() => void openPreparedAppUpdate()}
              style={[styles.updateNowButton, updateBusy && styles.disabledButton]}
            >
              <Text style={styles.updateNowButtonText}>{updateBusy ? 'Opening…' : 'UPDATE NOW'}</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              disabled={updateBusy}
              onPress={() => void dismissAvailableAppUpdate()}
              style={styles.updateLaterButton}
            >
              <Text style={styles.updateLaterButtonText}>LATER</Text>
            </Pressable>
          </View>
        </View>
      )}
    </View>
  );

  const renderWelcome = () => {
    const rentalEntryAvailable = deviceOwnerEnabled || settings.testingMode;
    return (
      <View style={styles.attractScreen}>
        {settings.attractVideoUri ? (
          <VideoView
            accessibilityLabel="Looping kiosk welcome wallpaper"
            contentFit="cover"
            nativeControls={false}
            player={attractVideoPlayer}
            surfaceType="textureView"
            style={StyleSheet.absoluteFill}
          />
        ) : (
          <View pointerEvents="none" style={styles.attractFallback}>
            <View style={styles.attractGlow} />
            <View style={styles.attractAccentGlow} />
          </View>
        )}
        <View pointerEvents="none" style={styles.attractScrim} />
        <Header
          adminTapProgress={adminTapProgress}
          coinSlotConnected={coinSlotConnected}
          displayName={settings.displayName}
          immersive
          logoUri={settings.attractLogoUri}
          onLogoTap={handleLogoTap}
        />
        <ScrollView
          contentContainerStyle={styles.attractContent}
          showsVerticalScrollIndicator
          style={styles.attractScroll}
        >
          <View style={styles.attractCopy}>
            <Text style={styles.attractEyebrow}>YOUR PHONE. YOUR TIME.</Text>
            <Text style={[styles.attractTitle, windowWidth < 400 && styles.attractTitleCompact]}>
              A little time.{'\n'}A lot to explore.
            </Text>
            <Text style={styles.attractDescription}>
              Insert coins to unlock all available apps. Your time starts when your rental begins.
            </Text>
            <View style={styles.attractRate}>
              <Text style={styles.attractRateLabel}>SIMPLE COIN RATES</Text>
              <View style={styles.attractRateList}>
                {settings.coinTimeRates.slice(0, 3).map((rate) => (
                  <View key={rate.coinValuePhp} style={styles.attractRateChip}>
                    <Text style={styles.attractRateValue}>{formatMoney(rate.coinValuePhp)}</Text>
                    <Text style={styles.attractRateTime}>
                      {formatDurationSeconds(secondsForCoinValue(rate.coinValuePhp, settings.coinTimeRates))}
                    </Text>
                  </View>
                ))}
                {settings.coinTimeRates.length > 3 && (
                  <Text style={styles.attractMoreRates}>+{settings.coinTimeRates.length - 3} more</Text>
                )}
              </View>
            </View>
            {!!sessionError && <Text accessibilityRole="alert" style={styles.attractError}>{sessionError}</Text>}
            {deviceOwnerCheckComplete && !deviceOwnerEnabled && !settings.testingMode && (
              <Text style={styles.attractFootnote}>
                Secure kiosk setup is required before rentals can begin.
              </Text>
            )}
            {settings.testingMode && (
              <Text style={styles.attractFootnote}>
                Testing mode is on · device is not locked down
              </Text>
            )}
          </View>
          <View style={styles.attractActionArea}>
            <Pressable
              accessibilityRole="button"
              disabled={!rentalEntryAvailable}
              onPress={startRentalPayment}
              style={({ pressed }) => [
                styles.attractAction,
                !rentalEntryAvailable && styles.disabledButton,
                pressed && rentalEntryAvailable && styles.attractActionPressed,
              ]}
            >
              <View style={styles.attractCoinIcon}>
                <Text style={styles.attractCoinIconText}>₱</Text>
              </View>
              <View style={styles.attractActionCopy}>
                <Text style={styles.attractActionTitle}>
                  {rentalEntryAvailable ? 'INSERT COINS TO BEGIN' : 'KIOSK SETUP REQUIRED'}
                </Text>
                <Text style={styles.attractActionSubtitle}>
                  {settings.testingMode && !deviceOwnerEnabled
                    ? 'Tap to simulate a test rental'
                    : deviceOwnerEnabled
                      ? 'Or insert a coin to start automatically'
                      : 'Ask the owner to finish device setup'}
                </Text>
              </View>
              <Text style={styles.attractActionArrow}>›</Text>
            </Pressable>
            <Text style={styles.attractHint}>YOUR RENTAL TIME ADDS UP WITH EVERY COIN</Text>
          </View>
          {visibleApps.length > 0 && (
            <View style={styles.attractApps}>
              <Text style={styles.attractAppsLabel}>AVAILABLE AFTER RENTAL STARTS</Text>
              <View style={styles.attractAppList}>
                {visibleApps.slice(0, 6).map((app) => (
                  <View key={app.packageName} style={styles.attractAppItem}>
                    <Image
                      accessibilityLabel={`${app.name} icon`}
                      source={{ uri: `data:image/png;base64,${app.iconBase64}` }}
                      style={styles.attractAppIcon}
                    />
                    <Text numberOfLines={1} style={styles.attractAppName}>{app.name}</Text>
                  </View>
                ))}
              </View>
            </View>
          )}
        </ScrollView>
      </View>
    );
  };

  const renderPayment = () => (
    <View style={styles.contentPage}>
      <View style={styles.pageHeading}>
        <View>
          <Text style={styles.pageEyebrow}>PHONE RENTAL ACCESS</Text>
          <Text style={styles.pageTitle}>Insert coins to continue</Text>
          <Text style={styles.pageDescription}>
            Coin time is calculated proportionally from the nearest configured rate. You can insert more coins to add time.
          </Text>
        </View>
        <Pressable accessibilityRole="button" onPress={cancelPayment} style={styles.secondaryButton}>
          <Text style={styles.secondaryButtonText}>Cancel</Text>
        </Pressable>
      </View>
      <View style={styles.coinPanel}>
        <View style={styles.coinPanelTop}>
          <View>
            <Text style={styles.coinPanelEyebrow}>TIME ADDED</Text>
            <Text style={styles.totalPrice}>{formatDurationSeconds(coinTimeSeconds)}</Text>
          </View>
          <View style={styles.coinStatus}>
            <View style={[styles.statusDot, !coinSlotConnected && styles.statusDotOffline]} />
            <Text style={styles.coinStatusText}>{coinSlotConnected ? 'COIN SLOT · CONNECTED' : 'COIN SLOT · OFFLINE'}</Text>
          </View>
        </View>
        <View style={styles.paymentProgress}>
          <View style={styles.amountRow}>
            <Text style={styles.amountLabel}>Coins inserted</Text>
            <Text style={styles.amountInserted}>{formatMoney(coinTotal)}</Text>
          </View>
          <View style={styles.progressTrack}>
            <View style={[styles.progressFill, { width: `${Math.min(100, coinTimeSeconds / 7200 * 100)}%` }]} />
          </View>
          <View style={styles.amountRow}>
            <Text style={styles.amountLabel}>Rental time ready</Text>
            <Text style={styles.amountDue}>{formatDurationSeconds(coinTimeSeconds)}</Text>
          </View>
        </View>
        <View style={styles.coinInstruction}>
          <View style={styles.coinGlyph}><Text style={styles.coinGlyphText}>₱</Text></View>
          <View style={styles.coinInstructionCopy}>
            <Text style={styles.coinInstructionTitle}>{canStartRental ? 'Time added' : 'Insert coins in the slot'}</Text>
            <Text style={styles.coinInstructionText}>
              {canStartRental
                ? 'Start the rental whenever you are ready. More coins add more time.'
                : 'Each accepted coin adds time proportionally using the rates set by the owner.'}
            </Text>
          </View>
        </View>
        <Text style={styles.coinConnectionNote}>
          {settings.testingMode
            ? 'TEST MODE: coin acceptor is not armed; use simulated coins below.'
            : coinSlotConnected
            ? coinSlotDetail
            : `${coinSlotDetail} Inserted coins cannot be detected until the coin slot connects.`}
        </Text>
        {!!coinEventMessage && (
          <Text accessibilityRole="alert" style={styles.coinConnectionNote}>{coinEventMessage}</Text>
        )}
        {!!sessionError && <Text accessibilityRole="alert" style={styles.settingsError}>{sessionError}</Text>}
        {(settings.testingMode || (__DEV__ && !coinSlotConnected)) && (
          <View style={styles.demoCoins}>
            <Text style={styles.demoLabel}>
              {settings.testingMode ? 'TEST MODE · SIMULATE ACCEPTED COIN' : 'SIMULATE ACCEPTED COIN · DEVELOPMENT ONLY'}
            </Text>
            <View style={styles.demoCoinButtons}>
              {settings.coinTimeRates.map((rate) => (
                <Pressable accessibilityRole="button" key={rate.coinValuePhp} onPress={() => acceptCoin(rate.coinValuePhp)} style={styles.demoCoinButton}>
                  <Text style={styles.demoCoinText}>+{formatMoney(rate.coinValuePhp)} / {formatDurationSeconds(secondsForCoinValue(rate.coinValuePhp, settings.coinTimeRates))}</Text>
                </Pressable>
              ))}
            </View>
          </View>
        )}
        <Pressable
          accessibilityRole="button"
          disabled={!canStartRental}
          onPress={() => void startRental()}
          style={[styles.primaryButton, !canStartRental && styles.disabledButton]}
        >
          <Text style={styles.primaryButtonText}>
            {settings.testingMode && !deviceOwnerEnabled ? 'Start test rental  →' : 'Start access to all apps  →'}
          </Text>
        </Pressable>
      </View>
    </View>
  );

  const renderRental = () => (
    <ScrollView contentContainerStyle={styles.rentalPage} showsVerticalScrollIndicator={false}>
      <View style={styles.rentalLiveBadge}><View style={styles.rentalLiveDot} /><Text style={styles.rentalLiveText}>{settings.testingMode ? 'TEST RENTAL · NOT LOCKED' : 'RENTAL ACTIVE'}</Text></View>
      <Text style={styles.pageEyebrow}>ALL ENABLED APPS</Text>
      <Text style={styles.pageTitle}>Choose an app to open</Text>
      <Text style={styles.pageDescription}>Your rental time continues while using an app.</Text>
      {settings.testingMode && (
        <View style={styles.noticeCard}>
          <Text style={styles.noticeTitle}>Testing mode</Text>
          <Text style={styles.noticeCopy}>This is a test session. Android remains unlocked, and users can leave this app or open other apps.</Text>
        </View>
      )}
      <View style={styles.timerCard}>
        <Text style={styles.timerLabel}>TIME REMAINING</Text>
        <Text style={styles.timerValue}>{formatTime(secondsRemaining)}</Text>
      </View>
      {!!appLaunchError && <Text accessibilityRole="alert" style={styles.settingsError}>{appLaunchError}</Text>}
      {!!sessionError && <Text accessibilityRole="alert" style={styles.settingsError}>{sessionError}</Text>}
      <View style={[styles.appGrid, styles.rentalAppGrid]}>
        {visibleApps.map((app) => (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Open ${app.name}`}
            key={app.packageName}
            onPress={() => void launchRentalApp(app)}
            style={({ pressed }) => [styles.rentalAppCard, pressed && styles.appCardPressed]}
          >
            <Image
              accessibilityLabel={`${app.name} icon`}
              source={{ uri: `data:image/png;base64,${app.iconBase64}` }}
              style={styles.rentalAppIcon}
            />
            <Text numberOfLines={1} style={styles.appName}>{app.name}</Text>
          </Pressable>
        ))}
      </View>
      <Text style={styles.timerFootnote}>
        A floating countdown stays visible while you use an app. When time expires, Loop Rental returns to the welcome screen.
      </Text>
      <Pressable accessibilityRole="button" onPress={resetKiosk} style={styles.secondaryButton}>
        <Text style={styles.secondaryButtonText}>End rental</Text>
      </Pressable>
    </ScrollView>
  );

  const renderExpired = () => (
    <View style={styles.centerPage}>
      <Text style={styles.pageEyebrow}>RENTAL SESSION ENDED</Text>
      <Text style={styles.expiredTitle}>Time is up.</Text>
      <Text style={styles.pageDescription}>
        The rental time has ended. Return to the kiosk screen to finish and start another session.
      </Text>
      {!!sessionError && <Text accessibilityRole="alert" style={styles.settingsError}>{sessionError}</Text>}
      <Pressable accessibilityRole="button" onPress={resetKiosk} style={styles.primaryButton}>
        <Text style={styles.primaryButtonText}>Back to apps  →</Text>
      </Pressable>
    </View>
  );

  const renderAdmin = () => {
    const freeStoragePercent = deviceDiagnostics && deviceDiagnostics.totalStorageBytes > 0
      ? (deviceDiagnostics.freeStorageBytes / deviceDiagnostics.totalStorageBytes) * 100
      : null;
    const deviceChecks = deviceDiagnostics
      ? [
        {
          label: 'Device-owner kiosk management',
          passed: deviceDiagnostics.deviceOwner,
          detail: deviceDiagnostics.deviceOwner
            ? 'Provisioned for managed kiosk mode.'
            : 'Not provisioned; secure Lock Task rentals are unavailable.',
        },
        {
          label: 'Screen lock',
          passed: deviceDiagnostics.secureLockScreen,
          detail: deviceDiagnostics.secureLockScreen
            ? 'A secure screen lock is configured.'
            : 'Set a secure screen lock in Android Settings.',
        },
        {
          label: 'USB debugging',
          passed: !deviceDiagnostics.adbEnabled,
          detail: deviceDiagnostics.adbEnabled
            ? 'ADB is enabled; disable it before public operation.'
            : 'ADB is disabled.',
        },
        {
          label: 'Developer options',
          passed: !deviceDiagnostics.developerOptionsEnabled,
          detail: deviceDiagnostics.developerOptionsEnabled
            ? 'Disable developer options before public operation.'
            : 'Developer options are disabled.',
        },
        {
          label: 'Device admin receiver',
          passed: deviceDiagnostics.deviceAdminActive,
          detail: deviceDiagnostics.deviceAdminActive
            ? 'Kiosk device admin is active.'
            : 'Device admin is inactive until kiosk provisioning is completed.',
        },
      ]
      : [];
    const storageIsLow = freeStoragePercent !== null && freeStoragePercent < 10;
    const renderOwnerToggle = (
      control: keyof DeviceOwnerControls,
      title: string,
      description: string,
    ) => (
      <View key={control} style={styles.ownerControlRow}>
        <View style={styles.ownerControlCopy}>
          <Text style={styles.diagnosticLabel}>{title}</Text>
          <Text style={styles.diagnosticDetail}>{description}</Text>
        </View>
        <Switch
          accessibilityRole="switch"
          accessibilityLabel={title}
          disabled={!deviceOwnerEnabled || deviceOwnerControlBusy || !deviceOwnerControls}
          onValueChange={(enabled) => {
            if (control === 'settingsAppHidden' && enabled) {
              Alert.alert(
                'Hide Android Settings?',
                'Users will not be able to open Settings while this is enabled. Make sure Loop Rental is working and the owner password is available before continuing.',
                [
                  { text: 'Cancel', style: 'cancel' },
                  {
                    text: 'Hide Settings',
                    style: 'destructive',
                    onPress: () => void updateDeviceOwnerControl(control, enabled),
                  },
                ],
              );
              return;
            }
            void updateDeviceOwnerControl(control, enabled);
          }}
          value={deviceOwnerControls?.[control] ?? false}
        />
      </View>
    );
    const selectedAdminSection = ADMIN_SECTIONS.find((section) => section.id === adminSection)
      ?? ADMIN_SECTIONS[0];
    return (
    <View style={[styles.adminLayout, compactAdmin && styles.adminLayoutCompact]}>
      <View style={[styles.adminSidebar, compactAdmin && styles.adminSidebarCompact]}>
        {!compactAdmin && (
          <View style={styles.adminSidebarHeading}>
            <Text style={styles.adminSidebarEyebrow}>LOOP RENTAL</Text>
            <Text style={styles.adminSidebarTitle}>Administration</Text>
            <Text style={styles.adminSidebarSubtitle}>Manage your kiosk</Text>
          </View>
        )}
        <ScrollView
          horizontal={compactAdmin}
          style={[
            styles.adminSidebarNavigation,
            compactAdmin && styles.adminSidebarNavigationCompact,
          ]}
          contentContainerStyle={[
            styles.adminNavigation,
            compactAdmin && styles.adminNavigationCompact,
          ]}
          showsHorizontalScrollIndicator={false}
          showsVerticalScrollIndicator={false}
        >
          {ADMIN_SECTIONS.map((section) => {
            const active = adminSection === section.id;
            return (
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                key={section.id}
                onPress={() => selectAdminSection(section.id)}
                style={[
                  styles.adminNavItem,
                  compactAdmin && styles.adminNavItemCompact,
                  active && styles.adminNavItemActive,
                ]}
              >
                <Text style={[styles.adminNavIcon, active && styles.adminNavIconActive]}>
                  {section.icon}
                </Text>
                <View style={styles.adminNavCopy}>
                  <Text style={[styles.adminNavLabel, active && styles.adminNavLabelActive]}>
                    {section.label}
                  </Text>
                  {!compactAdmin && (
                    <Text style={styles.adminNavDescription}>{section.description}</Text>
                  )}
                </View>
                {!compactAdmin && active && <View style={styles.adminNavActiveMark} />}
              </Pressable>
            );
          })}
        </ScrollView>
        {!compactAdmin && (
          <View style={styles.adminSidebarFooter}>
            <View style={[
              styles.adminOwnerDot,
              deviceOwnerEnabled && styles.adminOwnerDotActive,
            ]} />
            <View style={styles.adminSidebarFooterCopy}>
              <Text style={styles.adminSidebarFooterTitle}>
                {deviceOwnerEnabled ? 'Device Owner active' : 'Not provisioned'}
              </Text>
              <Text style={styles.adminSidebarFooterDetail}>
                {coinSlotConnected ? 'Coin acceptor connected' : 'Coin acceptor offline'}
              </Text>
            </View>
          </View>
        )}
      </View>
      <View style={styles.adminWorkspace}>
      <ScrollView contentContainerStyle={[styles.adminPage, styles.adminWorkspaceContent]} showsVerticalScrollIndicator={false}>
      <View style={[styles.pageHeading, compactAdmin && styles.adminPageHeadingCompact]}>
        <View style={styles.adminPageHeadingCopy}>
          <Text style={styles.pageEyebrow}>KIOSK CONFIGURATION</Text>
          <Text style={styles.pageTitle}>{selectedAdminSection.label}</Text>
          <Text style={styles.pageDescription}>{selectedAdminSection.description}</Text>
        </View>
        <View style={[styles.adminHeadingActions, compactAdmin && styles.adminHeadingActionsCompact]}>
          <Pressable accessibilityRole="button" onPress={() => void saveSettings()} style={styles.primaryButton}>
            <Text style={styles.primaryButtonText}>Save changes</Text>
          </Pressable>
          <Pressable accessibilityRole="button" onPress={() => setScreen('attract')} style={styles.secondaryButton}>
            <Text style={styles.secondaryButtonText}>← Exit</Text>
          </Pressable>
        </View>
      </View>
      {adminSection === 'overview' && (
        <View>
          <View style={styles.adminOverviewGrid}>
            <View style={styles.adminOverviewCard}>
              <Text style={styles.adminOverviewLabel}>DEVICE OWNER</Text>
              <Text style={styles.adminOverviewValue}>
                {deviceOwnerEnabled ? 'Provisioned' : 'Not set up'}
              </Text>
              <Text style={styles.adminOverviewDetail}>
                {deviceOwnerEnabled ? 'Kiosk policies are available.' : 'Required for secure Lock Task rentals.'}
              </Text>
            </View>
            <View style={styles.adminOverviewCard}>
              <Text style={styles.adminOverviewLabel}>RENTAL APPS</Text>
              <Text style={styles.adminOverviewValue}>{visibleApps.length} enabled</Text>
              <Text style={styles.adminOverviewDetail}>Apps available to customers.</Text>
            </View>
            <View style={styles.adminOverviewCard}>
              <Text style={styles.adminOverviewLabel}>COIN ACCEPTOR</Text>
              <Text style={styles.adminOverviewValue}>{coinSlotConnected ? 'Connected' : 'Not connected'}</Text>
              <Text style={styles.adminOverviewDetail}>{coinSlotDetail}</Text>
            </View>
            <View style={styles.adminOverviewCard}>
              <Text style={styles.adminOverviewLabel}>TEST MODE</Text>
              <Text style={styles.adminOverviewValue}>{draftSettings.testingMode ? 'Enabled' : 'Disabled'}</Text>
              <Text style={styles.adminOverviewDetail}>Testing does not lock Android.</Text>
            </View>
          </View>
          <View style={styles.adminOverviewLinks}>
            <Text style={styles.adminOverviewSectionTitle}>SETTINGS</Text>
            {ADMIN_SECTIONS.filter((section) => section.id !== 'overview').map((section) => (
              <Pressable
                accessibilityRole="button"
                key={section.id}
                onPress={() => selectAdminSection(section.id)}
                style={styles.adminOverviewLink}
              >
                <Text style={styles.adminOverviewLinkIcon}>{section.icon}</Text>
                <View style={styles.adminOverviewLinkCopy}>
                  <Text style={styles.adminOverviewLinkTitle}>{section.label}</Text>
                  <Text style={styles.adminOverviewLinkDescription}>{section.description}</Text>
                </View>
                <Text style={styles.adminOverviewArrow}>›</Text>
              </Pressable>
            ))}
          </View>
        </View>
      )}
      {adminSection === 'wifi' && (
        <>
          <View style={styles.kioskSetupCard}>
            <View style={styles.adminCardHeading}>
              <View style={styles.diagnosticsHeadingCopy}>
                <Text style={styles.adminSectionTitle}>CURRENT WI-FI CONNECTION</Text>
                <Text style={styles.adminHint}>View the connection used by this kiosk.</Text>
              </View>
              <Pressable
                accessibilityRole="button"
                disabled={wifiStatusBusy}
                onPress={() => void refreshWifiStatus()}
                style={[styles.secondaryButton, wifiStatusBusy && styles.disabledButton]}
              >
                <Text style={styles.secondaryButtonText}>
                  {wifiStatusBusy ? 'Refreshing…' : 'Refresh'}
                </Text>
              </Pressable>
            </View>
            {!!wifiStatusError && (
              <Text accessibilityRole="alert" style={styles.settingsError}>{wifiStatusError}</Text>
            )}
            {!installedAppsModule && (
              <Text accessibilityRole="alert" style={styles.settingsError}>
                Wi-Fi controls are available in the standalone Android app.
              </Text>
            )}
            {wifiStatus ? (
              <>
                <Text style={styles.wifiCurrentName}>
                  {!wifiStatus.wifiEnabled
                    ? 'Wi-Fi is turned off'
                    : wifiStatus.connected
                      ? wifiStatus.ssid ?? 'Connected to Wi-Fi'
                      : 'Not connected to Wi-Fi'}
                </Text>
                {wifiStatus.connected && (
                  <View style={styles.wifiStatusDetails}>
                    {!!wifiStatus.ipAddress && (
                      <Text style={styles.wifiStatusDetail}>IP address: {wifiStatus.ipAddress}</Text>
                    )}
                    {wifiStatus.linkSpeedMbps !== null && (
                      <Text style={styles.wifiStatusDetail}>Link speed: {wifiStatus.linkSpeedMbps} Mbps</Text>
                    )}
                  </View>
                )}
                {!wifiStatus.ssidAccessAvailable && (
                  <Text style={styles.wifiPrivacyNote}>
                    Android hides the network name until Location is enabled and Wi-Fi scan permission is granted. Use Scan for networks to request access.
                  </Text>
                )}
              </>
            ) : (
              <Text style={styles.emptyAppsCopy}>Wi-Fi status is not available yet.</Text>
            )}
          </View>
          <View style={styles.kioskSetupCard}>
            <View style={styles.adminCardHeading}>
              <View style={styles.diagnosticsHeadingCopy}>
                <Text style={styles.adminSectionTitle}>AVAILABLE NETWORKS</Text>
                <Text style={styles.adminHint}>
                  Android requires permission to scan nearby networks and controls the final connection.
                </Text>
              </View>
              <Pressable
                accessibilityRole="button"
                disabled={wifiScanBusy}
                onPress={() => void scanWifiNetworks()}
                style={[styles.secondaryButton, wifiScanBusy && styles.disabledButton]}
              >
                <Text style={styles.secondaryButtonText}>
                  {wifiScanBusy ? 'Scanning…' : 'Scan for networks'}
                </Text>
              </Pressable>
            </View>
            {!!wifiScanError && (
              <Text accessibilityRole="alert" style={styles.settingsError}>{wifiScanError}</Text>
            )}
            {!!wifiScanDetail && <Text style={styles.wifiPrivacyNote}>{wifiScanDetail}</Text>}
            {wifiNetworks.length === 0 ? (
              <Text style={styles.emptyAppsCopy}>
                {wifiScanBusy ? 'Waiting for Wi-Fi scan results…' : 'No networks listed. Turn on Wi-Fi and scan again.'}
              </Text>
            ) : (
              wifiNetworks.map((network) => {
                const selected = selectedWifiNetwork?.ssid === network.ssid;
                const connected = wifiStatus?.connected && wifiStatus.ssid === network.ssid;
                return (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                    key={network.ssid}
                    onPress={() => {
                      setSelectedWifiNetwork(network);
                      setWifiPassword('');
                      setWifiConnectionMessage('');
                      setWifiConnectionError('');
                    }}
                    style={[styles.wifiNetworkRow, selected && styles.wifiNetworkRowSelected]}
                  >
                    <View style={styles.wifiNetworkCopy}>
                      <Text numberOfLines={1} style={styles.wifiNetworkName}>{network.ssid}</Text>
                      <Text style={styles.wifiNetworkDetail}>
                        {wifiSecurityLabel(network.security)}
                        {' · '}
                        {network.signalDbm} dBm
                        {connected ? ' · Connected' : ''}
                      </Text>
                    </View>
                    <Text style={styles.wifiNetworkArrow}>{selected ? '✓' : '›'}</Text>
                  </Pressable>
                );
              })
            )}
            {selectedWifiNetwork && (
              <View style={styles.wifiConnectPanel}>
                <Text style={styles.diagnosticLabel}>Connect to {selectedWifiNetwork.ssid}</Text>
                {selectedWifiNetwork.security !== 'open' &&
                  selectedWifiNetwork.security !== 'enterprise' &&
                  selectedWifiNetwork.security !== 'unsupported' && (
                    <TextInput
                      accessibilityLabel={`Password for ${selectedWifiNetwork.ssid}`}
                      autoCapitalize="none"
                      autoCorrect={false}
                      onChangeText={setWifiPassword}
                      placeholder="Wi-Fi password"
                      secureTextEntry
                      style={styles.wifiPasswordInput}
                      value={wifiPassword}
                    />
                  )}
                {(selectedWifiNetwork.security === 'enterprise' ||
                  selectedWifiNetwork.security === 'unsupported') && (
                    <Text style={styles.wifiPrivacyNote}>
                      This network type cannot be configured here. Choose a WPA2, WPA3, or open network.
                    </Text>
                  )}
                <Text style={styles.wifiPrivacyNote}>
                  Android 10 or later is required. Android may show an approval prompt and decides when to connect. The password is sent to Android and is not stored by Loop Rental.
                </Text>
                <Pressable
                  accessibilityRole="button"
                  disabled={
                    wifiConnectionBusy ||
                    selectedWifiNetwork.security === 'enterprise' ||
                    selectedWifiNetwork.security === 'unsupported'
                  }
                  onPress={() => void requestWifiConnection()}
                  style={[
                    styles.primaryButton,
                    styles.wifiConnectButton,
                    (wifiConnectionBusy ||
                      selectedWifiNetwork.security === 'enterprise' ||
                      selectedWifiNetwork.security === 'unsupported') && styles.disabledButton,
                  ]}
                >
                  <Text style={styles.primaryButtonText}>
                    {wifiConnectionBusy ? 'Sending request…' : 'Request connection'}
                  </Text>
                </Pressable>
                {!!wifiConnectionError && (
                  <Text accessibilityRole="alert" style={styles.settingsError}>{wifiConnectionError}</Text>
                )}
                {!!wifiConnectionMessage && (
                  <Text style={styles.wifiSuccessMessage}>{wifiConnectionMessage}</Text>
                )}
              </View>
            )}
          </View>
        </>
      )}
      {adminSection === 'apps' && (
        <>
      <View style={styles.adminCard}>
        <View style={styles.adminCardHeading}>
          <View>
            <Text style={styles.adminSectionTitle}>INSTALLED APPS ON THIS DEVICE</Text>
            <Text style={styles.adminHint}>Only enabled apps are shown to customers.</Text>
          </View>
          <Pressable accessibilityRole="button" onPress={() => void refreshInstalledApps()} style={styles.secondaryButton}>
            <Text style={styles.secondaryButtonText}>Refresh apps</Text>
          </Pressable>
        </View>
        {appsStatus === 'loading' && <Text style={styles.emptyAppsCopy}>Scanning installed apps…</Text>}
        {appsStatus === 'unsupported' && (
          <Text style={styles.emptyAppsCopy}>App discovery is available in the standalone Android build, not in the web preview.</Text>
        )}
        {appsStatus === 'error' && <Text accessibilityRole="alert" style={styles.settingsError}>{appsError}</Text>}
        {appsStatus === 'ready' && installedApps.length === 0 && (
          <Text style={styles.emptyAppsCopy}>No launchable apps were found on this device.</Text>
        )}
        {installedApps.map((app) => {
          const enabled = draftSettings.enabledAppPackageNames.includes(app.packageName);
          return (
            <View key={app.packageName} style={styles.installedAppRow}>
              <View style={styles.appIconSmall}>
                <Image
                  accessibilityLabel={`${app.name} icon`}
                  source={{ uri: `data:image/png;base64,${app.iconBase64}` }}
                  style={styles.appIconSmallImage}
                />
              </View>
              <View style={styles.installedAppCopy}>
                <Text numberOfLines={1} style={styles.installedAppName}>{app.name}</Text>
                <Text numberOfLines={1} style={styles.installedAppPackage}>{app.packageName}</Text>
              </View>
              <Pressable
                accessibilityRole="switch"
                accessibilityState={{ checked: enabled }}
                accessibilityLabel={`${enabled ? 'Hide' : 'Show'} ${app.name} on the customer home screen`}
                onPress={() => toggleApp(app.packageName)}
                style={[styles.appToggle, enabled && styles.appToggleActive]}
              >
                <View style={[styles.appToggleKnob, enabled && styles.appToggleKnobActive]} />
              </Pressable>
            </View>
          );
        })}
      </View>
      <View style={styles.kioskSetupCard}>
        <View style={styles.adminCardHeading}>
          <View style={styles.installedAppCopy}>
            <Text style={styles.adminSectionTitle}>TESTING MODE</Text>
            <Text style={styles.adminHint}>
              Test rentals without device-owner setup. Simulated coins can be used; Android will not be locked and other apps remain accessible.
            </Text>
          </View>
          <Pressable
            accessibilityRole="switch"
            accessibilityState={{ checked: draftSettings.testingMode }}
            accessibilityLabel="Enable testing mode"
            onPress={() => setDraftSettings((current) => ({
              ...current,
              testingMode: !current.testingMode,
            }))}
            style={[styles.appToggle, draftSettings.testingMode && styles.appToggleActive]}
          >
            <View style={[styles.appToggleKnob, draftSettings.testingMode && styles.appToggleKnobActive]} />
          </Pressable>
        </View>
        {draftSettings.testingMode && (
          <Text style={styles.settingsError}>
            Testing mode must be turned off before using this phone for paid customer rentals.
          </Text>
        )}
      </View>
        </>
      )}
      {adminSection === 'rental' && (
        <>
      <View style={styles.kioskSetupCard}>
        <Text style={styles.adminSectionTitle}>WELCOME-SCREEN BRANDING</Text>
        <Text style={styles.adminHint}>
          Customize the kiosk name and optional logo shown in the welcome-screen header.
        </Text>
        <TextInput
          accessibilityLabel="Kiosk display name"
          maxLength={40}
          onChangeText={(displayName) => setDraftSettings((current) => ({ ...current, displayName }))}
          placeholder="Loop Rental"
          style={styles.displayNameInput}
          value={draftSettings.displayName}
        />
        {draftSettings.attractLogoUri ? (
          <Image
            accessibilityLabel="Selected welcome-screen logo preview"
            resizeMode="contain"
            source={{ uri: draftSettings.attractLogoUri }}
            style={styles.logoPreview}
          />
        ) : (
          <Text style={styles.wallpaperSelected}>No custom logo selected · the built-in mark will be shown</Text>
        )}
        <View style={styles.wallpaperActions}>
          <Pressable
            accessibilityRole="button"
            disabled={logoBusy}
            onPress={() => void chooseAttractLogo()}
            style={[styles.secondaryButton, logoBusy && styles.disabledButton]}
          >
            <Text style={styles.secondaryButtonText}>
              {logoBusy ? 'Saving logo…' : draftSettings.attractLogoUri ? 'Replace logo' : 'Choose logo'}
            </Text>
          </Pressable>
          {draftSettings.attractLogoUri && (
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                setDraftSettings((current) => ({ ...current, attractLogoUri: null }));
                setLogoMessage('Logo removal is pending. Save kiosk settings to confirm.');
              }}
              style={styles.secondaryButton}
            >
              <Text style={styles.secondaryButtonText}>Remove logo</Text>
            </Pressable>
          )}
        </View>
        {!!logoMessage && (
          <Text accessibilityRole="alert" style={styles.wallpaperMessage}>{logoMessage}</Text>
        )}
        <Text style={styles.adminHint}>PNG, JPEG, or WebP · maximum 5 MB. The image is stored locally on this phone.</Text>
      </View>
      <View style={styles.kioskSetupCard}>
        <Text style={styles.adminSectionTitle}>WELCOME-SCREEN WALLPAPER</Text>
        <Text style={styles.adminHint}>
          Choose a silent looping video for the idle attract screen. Coins inserted on that screen start payment automatically.
        </Text>
        <View style={styles.wallpaperActions}>
          <Pressable
            accessibilityRole="button"
            disabled={wallpaperBusy}
            onPress={() => void chooseAttractVideo()}
            style={[styles.secondaryButton, wallpaperBusy && styles.disabledButton]}
          >
            <Text style={styles.secondaryButtonText}>
              {wallpaperBusy ? 'Saving video…' : draftSettings.attractVideoUri ? 'Replace wallpaper video' : 'Choose wallpaper video'}
            </Text>
          </Pressable>
          {draftSettings.attractVideoUri && (
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                setDraftSettings((current) => ({ ...current, attractVideoUri: null }));
                setWallpaperMessage('Wallpaper removal is pending. Save kiosk settings to confirm.');
              }}
              style={styles.secondaryButton}
            >
              <Text style={styles.secondaryButtonText}>Remove</Text>
            </Pressable>
          )}
        </View>
        <Text style={styles.wallpaperSelected}>
          {draftSettings.attractVideoUri ? 'Video selected · looping and muted on the idle screen' : 'No custom video selected · built-in attract screen will be shown'}
        </Text>
        {!!wallpaperMessage && (
          <Text accessibilityRole="alert" style={styles.wallpaperMessage}>{wallpaperMessage}</Text>
        )}
        <Text style={styles.adminHint}>Select a video under 100 MB from this phone. Changes take effect after saving kiosk settings.</Text>
      </View>
      <View style={styles.adminRatesHeader}>
        <View>
          <Text style={styles.adminSectionTitle}>COIN VALUE → RENTAL TIME</Text>
          <Text style={styles.adminHint}>Each accepted coin adds time proportionally. If its exact value is missing, a configured coin value is scaled to calculate its time.</Text>
        </View>
        <Pressable accessibilityRole="button" onPress={addCoinTimeRate} style={styles.secondaryButton}>
          <Text style={styles.secondaryButtonText}>+ Add coin value</Text>
        </Pressable>
      </View>
      {draftSettings.coinTimeRates.map((rate, index) => (
        <View key={`coin-time-rate-${index}`} style={styles.adminRateRow}>
          <View style={styles.adminRateField}>
            <Text style={styles.adminHint}>COIN VALUE (PHP)</Text>
            <TextInput
              accessibilityLabel={`Coin value ${index + 1} in Philippine pesos`}
              keyboardType="number-pad"
              onChangeText={(value) => updateCoinTimeRate(index, 'coinValuePhp', value)}
              style={styles.priceInput}
              value={String(rate.coinValuePhp)}
            />
          </View>
          <View style={styles.adminRateField}>
            <Text style={styles.adminHint}>TIME ADDED (MINUTES)</Text>
            <TextInput
              accessibilityLabel={`Time added for coin value ${index + 1}, in minutes`}
              keyboardType="number-pad"
              onChangeText={(value) => updateCoinTimeRate(index, 'minutes', value)}
              style={styles.priceInput}
              value={String(rate.minutes)}
            />
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Remove coin value ${index + 1}`}
            disabled={draftSettings.coinTimeRates.length === 1}
            onPress={() => removeCoinTimeRate(index)}
            style={[styles.secondaryButton, draftSettings.coinTimeRates.length === 1 && styles.disabledButton]}
          >
            <Text style={styles.secondaryButtonText}>Remove</Text>
          </Pressable>
        </View>
      ))}
        </>
      )}
      {adminSection === 'updates' && (
        <>
      <View style={styles.kioskSetupCard}>
        <Text style={styles.adminSectionTitle}>IN-APP UPDATES</Text>
        <Text style={styles.adminHint}>
          Loop Rental checks its built-in update source on idle-screen launch/resume and every 6 hours. New versions show an Update now / Later notice; they are never installed without an administrator action.
        </Text>
        <Pressable
          accessibilityRole="button"
          disabled={updateBusy}
          onPress={() => void checkForAppUpdate()}
          style={[styles.secondaryButton, updateBusy && styles.disabledButton]}
        >
          <Text style={styles.secondaryButtonText}>{updateBusy ? 'Checking update…' : 'Check for updates'}</Text>
        </Pressable>
        {availableAppUpdate && (
          <View style={styles.adminUpdateReady}>
            <Text style={styles.adminHint}>
              Verified update {availableAppUpdate.version} (build {availableAppUpdate.versionCode}) is ready to open in Android&apos;s installer.
            </Text>
            <Pressable
              accessibilityRole="button"
              disabled={updateBusy}
              onPress={() => void openPreparedAppUpdate()}
              style={[styles.primaryButton, updateBusy && styles.disabledButton]}
            >
              <Text style={styles.primaryButtonText}>{updateBusy ? 'Opening installer…' : 'Open Android installer'}</Text>
            </Pressable>
          </View>
        )}
        {!!updateMessage && <Text accessibilityRole="alert" style={styles.coinConnectionNote}>{updateMessage}</Text>}
        <Text style={styles.adminHint}>
          Updates are downloaded and checked for the Loop Rental package, a higher version code, and the matching signing certificate. Android&apos;s installer opens only after you tap Update now and may require confirmation or permission to install apps from Loop Rental.
        </Text>
      </View>
        </>
      )}
      {adminSection === 'device' && (
        <>
      <View style={styles.kioskSetupCard}>
        <Text style={styles.adminSectionTitle}>SECURE KIOSK MODE</Text>
        <Text style={styles.adminHint}>
          {deviceOwnerEnabled
            ? draftSettings.testingMode
              ? 'Device-owner kiosk locking is available, but Testing Mode will skip locking during test rentals.'
              : 'This phone is provisioned for device-owner kiosk locking.'
            : 'Not provisioned. True kiosk mode needs a dedicated phone factory-reset and enrolled as device owner before rentals can start.'}
        </Text>
      </View>
      <View style={styles.kioskSetupCard}>
        <Text style={styles.adminSectionTitle}>SMART CHARGING</Text>
        <Text style={styles.adminHint}>
          Set the phone battery percentage at which the ESP32 enables and stops charging. The charger turns on at or below the start level and turns off at or above the stop level.
        </Text>
        <View style={styles.adminRatesHeader}>
          <View style={styles.adminRateField}>
            <Text style={styles.adminHint}>START CHARGING AT OR BELOW (%)</Text>
            <TextInput
              accessibilityLabel="Smart charging start percentage"
              keyboardType="number-pad"
              maxLength={2}
              onChangeText={(text) => {
                const parsed = Number.parseInt(text, 10);
                setDraftSettings((current) => ({
                  ...current,
                  chargeStartPercent: Number.isNaN(parsed) ? 0 : parsed,
                }));
              }}
              style={styles.priceInput}
              value={String(draftSettings.chargeStartPercent)}
            />
          </View>
          <View style={styles.adminRateField}>
            <Text style={styles.adminHint}>STOP CHARGING AT OR ABOVE (%)</Text>
            <TextInput
              accessibilityLabel="Smart charging stop percentage"
              keyboardType="number-pad"
              maxLength={3}
              onChangeText={(text) => {
                const parsed = Number.parseInt(text, 10);
                setDraftSettings((current) => ({
                  ...current,
                  chargeStopPercent: Number.isNaN(parsed) ? 0 : parsed,
                }));
              }}
              style={styles.priceInput}
              value={String(draftSettings.chargeStopPercent)}
            />
          </View>
        </View>
        <Text style={styles.wifiPrivacyNote}>
          Start must be 0–99%, stop must be 1–100%, and start must be lower than stop. Changes apply when you save kiosk settings. Defaults: 20% and 90%.
        </Text>
      </View>
      <View style={styles.kioskSetupCard}>
        <View style={styles.adminCardHeading}>
          <View style={styles.diagnosticsHeadingCopy}>
            <Text style={styles.adminSectionTitle}>FLOATING RENTAL TIMER</Text>
            <Text style={styles.adminHint}>
              Android displays a movable countdown over rental apps. Allow this access before starting rentals; when time expires, Loop Rental returns to its welcome screen.
            </Text>
          </View>
          <Pressable
            accessibilityRole="button"
            disabled={timerOverlayBusy}
            onPress={() => void refreshTimerOverlayPermission()}
            style={[styles.secondaryButton, timerOverlayBusy && styles.disabledButton]}
          >
            <Text style={styles.secondaryButtonText}>Refresh</Text>
          </Pressable>
        </View>
        <Text
          accessibilityRole={timerOverlayAllowed ? 'text' : 'alert'}
          style={timerOverlayAllowed ? styles.diagnosticDetail : styles.settingsError}
        >
          {timerOverlayMessage || (timerOverlayAllowed ? 'Enabled' : 'Permission not enabled')}
        </Text>
        <Pressable
          accessibilityRole="button"
          disabled={timerOverlayBusy || !installedAppsModule}
          onPress={() => void requestTimerOverlayPermission()}
          style={[styles.secondaryButton, (timerOverlayBusy || !installedAppsModule) && styles.disabledButton]}
        >
          <Text style={styles.secondaryButtonText}>
            {timerOverlayAllowed ? 'Manage overlay access' : 'Enable floating timer'}
          </Text>
        </Pressable>
      </View>
      <View style={styles.kioskSetupCard}>
        <View style={styles.adminCardHeading}>
          <View style={styles.diagnosticsHeadingCopy}>
            <Text style={styles.adminSectionTitle}>DEVICE OWNER CONTROLS</Text>
            <Text style={styles.adminHint}>
              Android policy switches are persisted on this device. Changes require Device Owner.
            </Text>
          </View>
          <Pressable
            accessibilityRole="button"
            disabled={deviceOwnerControlBusy}
            onPress={() => void refreshDeviceOwnerControls()}
            style={[styles.secondaryButton, deviceOwnerControlBusy && styles.disabledButton]}
          >
            <Text style={styles.secondaryButtonText}>Refresh</Text>
          </Pressable>
        </View>
        {!deviceOwnerEnabled && (
          <Text style={styles.settingsError}>
            Provision this dedicated phone as Device Owner to enable system controls. These options are disabled until then.
          </Text>
        )}
        {!!deviceOwnerControlsError && (
          <Text accessibilityRole="alert" style={styles.settingsError}>{deviceOwnerControlsError}</Text>
        )}
        {deviceOwnerControls ? (
          <>
            {renderOwnerToggle('defaultLauncher', 'Set as default Home launcher', 'Make Loop Rental the persistent Android HOME app.')}
            {renderOwnerToggle('kioskMode', 'Enable Lock Task kiosk mode', 'Allow only Loop Rental and enabled rental apps while kiosk mode is active.')}
            {renderOwnerToggle('autoStartOnBoot', 'Auto-start on boot', 'Launch Loop Rental after Android finishes booting. Android may prefer the persistent HOME launcher.')}
            {renderOwnerToggle('hideStatusBar', 'Hide status bar', 'Use Device Owner status-bar policy and immersive display.')}
            {renderOwnerToggle('hideNavigationBar', 'Hide navigation bar', 'Use Android immersive sticky display flags. Device firmware can still control system gestures.')}
            {renderOwnerToggle('disableKeyguard', 'Disable lock screen', 'Remove the secure lock screen while kiosk policy is enabled. Use only on a dedicated kiosk phone.')}
            {renderOwnerToggle('settingsAppHidden', 'Hide Android Settings app', 'Prevents normal users from opening Settings. Restore it here before maintenance.')}
            {renderOwnerToggle('cameraDisabled', 'Disable camera', 'Device Owner policy disables cameras until this switch is turned off.')}
            {renderOwnerToggle('screenCaptureDisabled', 'Disable screen capture', 'Prevent screenshots and screen capture on supported Android versions.')}
          </>
        ) : (
          <Text style={styles.emptyAppsCopy}>Loading device-owner controls…</Text>
        )}
        <View style={styles.permissionAction}>
          <View style={styles.ownerControlCopy}>
            <Text style={styles.diagnosticLabel}>Grant required runtime permissions</Text>
            <Text style={styles.diagnosticDetail}>
              Requests only Bluetooth scan/connect permissions used by the coin acceptor. Camera, location, phone, and broad storage permissions are not needed by this kiosk.
            </Text>
          </View>
          <Pressable
            accessibilityRole="button"
            disabled={!deviceOwnerEnabled}
            onPress={() => void requestCoinSlotPermissions()}
            style={[styles.secondaryButton, !deviceOwnerEnabled && styles.disabledButton]}
          >
            <Text style={styles.secondaryButtonText}>Request Bluetooth access</Text>
          </Pressable>
        </View>
        <Pressable
          accessibilityRole="button"
          disabled={!deviceOwnerEnabled}
          onPress={requestExitKiosk}
          style={[styles.dangerButton, !deviceOwnerEnabled && styles.disabledButton]}
        >
          <Text style={styles.dangerButtonText}>Exit kiosk mode (owner password)</Text>
        </Pressable>
        <Text style={styles.adminHint}>
          Exit restores system UI and Settings but keeps Loop Rental enrolled as Device Owner. Removing Device Owner is deliberately not available as an in-app shortcut.
        </Text>
      </View>
        </>
      )}
      {adminSection === 'health' && (
        <>
      <View style={styles.kioskSetupCard}>
        <View style={styles.adminCardHeading}>
          <View style={styles.diagnosticsHeadingCopy}>
            <Text style={styles.adminSectionTitle}>DEVICE SECURITY & HEALTH</Text>
            <Text style={styles.adminHint}>Read-only status and safe recommendations for this phone.</Text>
          </View>
          <Pressable
            accessibilityRole="button"
            disabled={deviceDiagnosticsBusy}
            onPress={() => void refreshDeviceDiagnostics()}
            style={[styles.secondaryButton, deviceDiagnosticsBusy && styles.disabledButton]}
          >
            <Text style={styles.secondaryButtonText}>
              {deviceDiagnosticsBusy ? 'Refreshing…' : 'Refresh report'}
            </Text>
          </Pressable>
        </View>
        {!!deviceDiagnosticsError && (
          <Text accessibilityRole="alert" style={styles.settingsError}>{deviceDiagnosticsError}</Text>
        )}
        {deviceDiagnostics && (
          <>
            <Text style={styles.diagnosticsSubheading}>SECURITY CHECKS</Text>
            {deviceChecks.map((check) => (
              <View key={check.label} style={styles.diagnosticRow}>
                <View style={[styles.diagnosticStateDot, check.passed ? styles.diagnosticStateGood : styles.diagnosticStateWarning]} />
                <View style={styles.diagnosticRowCopy}>
                  <Text style={styles.diagnosticLabel}>{check.label}</Text>
                  <Text style={styles.diagnosticDetail}>{check.detail}</Text>
                </View>
                <Text style={[styles.diagnosticStateText, check.passed ? styles.diagnosticGoodText : styles.diagnosticWarningText]}>
                  {check.passed ? 'OK' : 'CHECK'}
                </Text>
              </View>
            ))}
            <Text style={styles.diagnosticsSubheading}>DEVICE DETAILS</Text>
            <View style={styles.diagnosticGrid}>
              {[
                ['Manufacturer', deviceDiagnostics.manufacturer],
                ['Model', deviceDiagnostics.model],
                ['Brand / device', `${deviceDiagnostics.brand} / ${deviceDiagnostics.device}`],
                ['Android version', `${deviceDiagnostics.androidVersion} (API ${deviceDiagnostics.androidApi})`],
                ['Security patch', deviceDiagnostics.securityPatch || 'Unavailable'],
                ['Loop Rental', `${deviceDiagnostics.appVersion} (${deviceDiagnostics.appVersionCode})`],
                ['Lock Task mode', deviceDiagnostics.lockTaskState],
                ['Device provisioned', deviceDiagnostics.deviceProvisioned ? 'Yes' : 'No'],
              ].map(([label, value]) => (
                <View key={label} style={styles.diagnosticDetailCell}>
                  <Text style={styles.diagnosticDetailLabel}>{label}</Text>
                  <Text selectable style={styles.diagnosticDetailValue}>{value}</Text>
                </View>
              ))}
            </View>
            <Text style={styles.diagnosticsSubheading}>STORAGE & BATTERY</Text>
            <View style={styles.diagnosticGrid}>
              {[
                ['Internal storage free', `${formatBytes(deviceDiagnostics.freeStorageBytes)} / ${formatBytes(deviceDiagnostics.totalStorageBytes)}`],
                ['Storage available', freeStoragePercent === null ? 'Unavailable' : `${freeStoragePercent.toFixed(1)}%`],
                ['Loop Rental app data', formatBytes(deviceDiagnostics.appDataBytes)],
                ['Loop Rental cache', formatBytes(deviceDiagnostics.appCacheBytes)],
                ['Battery', deviceDiagnostics.batteryPercent < 0 ? 'Unavailable' : `${deviceDiagnostics.batteryPercent}%`],
                ['Battery state', deviceDiagnostics.batteryCharging ? 'Charging / full' : 'Not charging'],
                ['Battery temperature', deviceDiagnostics.batteryTemperatureC < 0 ? 'Unavailable' : `${deviceDiagnostics.batteryTemperatureC.toFixed(1)} °C`],
              ].map(([label, value]) => (
                <View key={label} style={styles.diagnosticDetailCell}>
                  <Text style={styles.diagnosticDetailLabel}>{label}</Text>
                  <Text style={styles.diagnosticDetailValue}>{value}</Text>
                </View>
              ))}
            </View>
            <Text style={styles.diagnosticsSubheading}>SAFE RECOMMENDATIONS</Text>
            <View style={styles.recommendationBox}>
              <Text style={styles.recommendationText}>
                {storageIsLow
                  ? '• Storage is below 10% free. Remove unused downloads or apps in Android Settings before the device runs out of space.'
                  : '• Keep at least 10% of internal storage free for Android and app updates.'}
              </Text>
              {deviceDiagnostics.adbEnabled && (
                <Text style={styles.recommendationText}>• Turn off USB debugging before placing this device in public service.</Text>
              )}
              {deviceDiagnostics.developerOptionsEnabled && (
                <Text style={styles.recommendationText}>• Turn off Developer options for a production kiosk device.</Text>
              )}
              {!deviceDiagnostics.secureLockScreen && (
                <Text style={styles.recommendationText}>• Configure a secure screen lock so the owner can protect device access.</Text>
              )}
              {!deviceDiagnostics.deviceOwner && (
                <Text style={styles.recommendationText}>• Provision this dedicated phone as device owner before accepting paid rentals.</Text>
              )}
              <Text style={styles.recommendationText}>
                • Install Android security updates from Settings when the manufacturer provides them. The patch date above is reported by Android; it does not verify update availability.
              </Text>
              <Text style={styles.recommendationText}>
                • Avoid force-stopping Loop Rental or restricting its background activity; the timer and coin connection rely on the app remaining available.
              </Text>
              <Text style={styles.diagnosticsPrivacyNote}>
                This report reads device status only. It does not display IMEI, serial number, accounts, or location, and does not change system settings.
              </Text>
            </View>
          </>
        )}
      </View>
        </>
      )}
      {!!settingsError && <Text accessibilityRole="alert" style={styles.settingsError}>{settingsError}</Text>}
      {adminSection !== 'updates' && (
        <View style={styles.hardwareNotice}>
          <Text style={styles.hardwareNoticeText}>
            {draftSettings.testingMode
              ? 'Testing Mode simulates coin payments and rental timers only. It does not lock Android; turn it off and provision device-owner mode before accepting real customers.'
              : 'Rental sessions allow only the enabled apps and the kiosk app in Android Lock Task Mode. Device-owner provisioning is required for full lockdown.'}
          </Text>
        </View>
      )}
    </ScrollView>
      </View>
    </View>
    );
  };

  return (
    <SafeAreaView style={[styles.safeArea, screen === 'attract' && styles.safeAreaAttract]}>
        <StatusBar hidden={screen === 'attract'} style={screen === 'welcome' || screen === 'attract' ? 'light' : 'dark'} />
        {screen !== 'welcome' && screen !== 'attract' && screen !== 'licenseActivation' && (
          <Header
            adminTapProgress={adminTapProgress}
            coinSlotConnected={coinSlotConnected}
            displayName={settings.displayName}
            logoUri={settings.attractLogoUri}
            onLogoTap={handleLogoTap}
          />
        )}
        <View style={[styles.main, (screen === 'welcome' || screen === 'attract') && styles.mainImmersive]}>
          {screen === 'ownerCheck' && (
            <View style={styles.centerPage}>
              <Text style={styles.pageTitle}>Preparing kiosk…</Text>
            </View>
          )}
          {screen === 'licenseActivation' && renderLicenseActivation()}
          {screen === 'ownerSetup' && renderOwnerPasswordScreen(true)}
          {screen === 'ownerAuth' && renderOwnerPasswordScreen(false)}
          {screen === 'ownerUnavailable' && renderOwnerUnavailable()}
          {screen === 'attract' && renderAttract()}
          {screen === 'welcome' && renderWelcome()}
          {screen === 'payment' && renderPayment()}
          {screen === 'rental' && renderRental()}
          {screen === 'expired' && renderExpired()}
          {screen === 'admin' && renderAdmin()}
        </View>
        {screen !== 'welcome' && screen !== 'attract' && screen !== 'licenseActivation' && (
          <View style={styles.footer}>
            <Text style={styles.footerLeft}>LOOP SELF-SERVICE RENTAL</Text>
            <Text style={styles.footerRight}>COIN ACCEPTOR <Text style={coinSlotConnected ? styles.footerConnected : styles.footerOffline}>● {coinSlotConnected ? 'CONNECTED' : 'NOT CONNECTED'}</Text></Text>
          </View>
        )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: '#f4f5f1' },
  safeAreaAttract: { backgroundColor: '#000' },
  header: { minHeight: 76, paddingHorizontal: 24, backgroundColor: '#fff', borderBottomWidth: 1, borderBottomColor: '#e8eae5', flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  headerImmersive: { position: 'absolute', top: 0, left: 0, right: 0, zIndex: 3, minHeight: 72, paddingHorizontal: 24, backgroundColor: 'transparent', borderBottomWidth: 0 },
  brand: { minHeight: 64, minWidth: 220, paddingVertical: 10, paddingHorizontal: 8, flexDirection: 'row', alignItems: 'center', gap: 10 },
  brandImmersive: { minWidth: 0 },
  brandMark: { width: 34, height: 34, borderRadius: 11, backgroundColor: '#ed7856', alignItems: 'center', justifyContent: 'center' },
  brandMarkInner: { width: 14, height: 14, borderRadius: 5, borderWidth: 2, borderColor: '#fff7f1' },
  brandLogo: { width: 36, height: 36, borderRadius: 8 },
  brandName: { maxWidth: 180, color: '#26332c', fontSize: 21, letterSpacing: -0.7, fontWeight: '800' },
  brandMode: { marginLeft: 4, color: '#89918a', fontSize: 9, letterSpacing: 1.5, fontWeight: '700' },
  immersiveHeaderText: { color: '#fff' },
  immersiveHeaderMuted: { color: 'rgba(255,255,255,0.68)' },
  statusPill: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, paddingVertical: 9, borderRadius: 20, backgroundColor: '#f2f3ef' },
  statusPillImmersive: { backgroundColor: 'rgba(14,24,19,0.52)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.2)' },
  statusDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: '#65a66e' },
  statusDotOffline: { backgroundColor: '#d39b5c' },
  statusText: { color: '#6f7871', fontSize: 9, letterSpacing: 0.8, fontWeight: '700' },
  main: { flex: 1, paddingHorizontal: 30, paddingVertical: 18 },
  mainImmersive: { paddingHorizontal: 0, paddingVertical: 0 },
  attractStartScreen: { flex: 1, overflow: 'hidden', backgroundColor: '#000' },
  attractStartFallback: { ...StyleSheet.absoluteFill, backgroundColor: '#000' },
  attractStartTapTarget: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center' },
  attractStartText: {
    color: '#fff',
    fontFamily: 'monospace',
    fontSize: 30,
    fontWeight: '900',
    letterSpacing: 4,
    textShadowColor: '#39ff88',
    textShadowOffset: { width: 0, height: 0 },
    textShadowRadius: 14,
  },
  attractStartPressed: { opacity: 0.7 },
  updateNotice: {
    position: 'absolute',
    left: 16,
    right: 16,
    bottom: 22,
    alignSelf: 'center',
    maxWidth: 620,
    padding: 16,
    borderRadius: 16,
    borderWidth: 2,
    borderColor: '#ed7856',
    backgroundColor: 'rgba(17,17,17,0.94)',
    shadowColor: '#000',
    shadowOpacity: 0.3,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 5 },
    elevation: 8,
  },
  updateNoticeCopy: { marginBottom: 12 },
  updateNoticeTitle: { color: '#fff', fontSize: 14, letterSpacing: 0.8, fontWeight: '900' },
  updateNoticeDescription: { marginTop: 4, color: 'rgba(255,255,255,0.82)', fontSize: 12, lineHeight: 17 },
  updateNoticeActions: { flexDirection: 'row', justifyContent: 'flex-end', alignItems: 'center', gap: 10 },
  updateNowButton: { minHeight: 40, paddingHorizontal: 16, borderRadius: 10, alignItems: 'center', justifyContent: 'center', backgroundColor: '#ed7856' },
  updateNowButtonText: { color: '#fff', fontSize: 11, letterSpacing: 0.6, fontWeight: '900' },
  updateLaterButton: { minHeight: 40, paddingHorizontal: 14, alignItems: 'center', justifyContent: 'center' },
  updateLaterButtonText: { color: '#fff', fontSize: 11, letterSpacing: 0.6, fontWeight: '800' },
  attractScreen: { flex: 1, overflow: 'hidden', backgroundColor: '#17231d' },
  attractFallback: { ...StyleSheet.absoluteFill, backgroundColor: '#17231d' },
  attractGlow: { position: 'absolute', top: '-30%', right: '-8%', width: 520, height: 520, borderRadius: 260, backgroundColor: 'rgba(90,125,91,0.25)' },
  attractAccentGlow: { position: 'absolute', bottom: '-46%', left: '-16%', width: 620, height: 620, borderRadius: 310, backgroundColor: 'rgba(237,120,86,0.16)' },
  attractScrim: { ...StyleSheet.absoluteFill, backgroundColor: 'rgba(8,17,12,0.58)' },
  attractScroll: { flex: 1 },
  attractContent: { flexGrow: 1, width: '100%', maxWidth: 1120, alignSelf: 'center', justifyContent: 'center', paddingHorizontal: 26, paddingTop: 84, paddingBottom: 24 },
  attractCopy: { maxWidth: 660 },
  attractEyebrow: { color: '#ffb08f', fontSize: 11, letterSpacing: 2.2, fontWeight: '800' },
  attractTitle: { marginTop: 13, color: '#fff', fontSize: 44, lineHeight: 51, letterSpacing: -1.3, fontWeight: '800' },
  attractTitleCompact: { fontSize: 35, lineHeight: 41 },
  attractDescription: { maxWidth: 480, marginTop: 13, color: 'rgba(255,255,255,0.83)', fontSize: 15, lineHeight: 23 },
  attractRate: { marginTop: 23 },
  attractRateLabel: { color: 'rgba(255,255,255,0.7)', fontSize: 9, letterSpacing: 1.4, fontWeight: '800' },
  attractRateList: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 9, marginTop: 9 },
  attractRateChip: { minWidth: 82, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 11, borderWidth: 1, borderColor: 'rgba(255,255,255,0.2)', backgroundColor: 'rgba(255,255,255,0.1)' },
  attractRateValue: { color: '#fff', fontSize: 14, fontWeight: '800' },
  attractRateTime: { marginTop: 2, color: 'rgba(255,255,255,0.72)', fontSize: 10 },
  attractMoreRates: { color: 'rgba(255,255,255,0.7)', fontSize: 10, fontWeight: '700' },
  attractError: { marginTop: 14, color: '#ffd1c3', fontSize: 11, lineHeight: 17 },
  attractFootnote: { marginTop: 12, color: '#ffd7a3', fontSize: 10, fontWeight: '600' },
  attractActionArea: { width: '100%', maxWidth: 440, marginTop: 25 },
  attractAction: { minHeight: 76, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 17, borderRadius: 16, backgroundColor: '#ed7856', gap: 13, shadowColor: '#000', shadowOpacity: 0.22, shadowRadius: 14, shadowOffset: { width: 0, height: 7 }, elevation: 6 },
  attractActionPressed: { transform: [{ scale: 0.98 }], backgroundColor: '#d96a4b' },
  attractCoinIcon: { width: 42, height: 42, alignItems: 'center', justifyContent: 'center', borderRadius: 21, borderWidth: 2, borderColor: 'rgba(255,255,255,0.8)' },
  attractCoinIconText: { color: '#fff', fontSize: 23, fontWeight: '800' },
  attractActionCopy: { flex: 1 },
  attractActionTitle: { color: '#fff', fontSize: 12, letterSpacing: 0.8, fontWeight: '900' },
  attractActionSubtitle: { marginTop: 4, color: 'rgba(255,255,255,0.88)', fontSize: 10 },
  attractActionArrow: { color: '#fff', fontSize: 31, lineHeight: 34, fontWeight: '300' },
  attractHint: { marginTop: 10, color: 'rgba(255,255,255,0.65)', fontSize: 8, letterSpacing: 1.3, fontWeight: '700' },
  attractApps: { marginTop: 25 },
  attractAppsLabel: { color: 'rgba(255,255,255,0.67)', fontSize: 8, letterSpacing: 1.2, fontWeight: '800' },
  attractAppList: { flexDirection: 'row', flexWrap: 'wrap', gap: 12, marginTop: 9 },
  attractAppItem: { width: 58, alignItems: 'center', gap: 5 },
  attractAppIcon: { width: 34, height: 34, borderRadius: 10 },
  attractAppName: { maxWidth: 58, color: 'rgba(255,255,255,0.84)', fontSize: 8 },
  homePage: { width: '100%', maxWidth: 1100, alignSelf: 'center', paddingBottom: 16 },
  pageHeading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 16, marginBottom: 20 },
  pageEyebrow: { color: '#e17452', fontSize: 9, letterSpacing: 1.4, fontWeight: '800' },
  pageTitle: { marginTop: 7, color: '#28352d', fontSize: 29, letterSpacing: -0.9, fontWeight: '700' },
  pageDescription: { marginTop: 5, color: '#818982', fontSize: 12, lineHeight: 18 },
  priceBadge: { minWidth: 140, paddingHorizontal: 15, paddingVertical: 10, borderRadius: 11, backgroundColor: '#fff', borderWidth: 1, borderColor: '#e6e9e3', alignItems: 'flex-end' },
  priceBadgeLabel: { color: '#8b938c', fontSize: 8, letterSpacing: 1, fontWeight: '700' },
  priceBadgeValue: { marginTop: 3, color: '#28382f', fontSize: 19, fontWeight: '800' },
  priceBadgeDuration: { color: '#7b847c', fontSize: 9 },
  appGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 14 },
  appCard: { width: 170, minHeight: 175, padding: 16, borderRadius: 14, borderWidth: 1, borderColor: '#e6e9e3', backgroundColor: '#fff', alignItems: 'flex-start', justifyContent: 'center' },
  appCardPressed: { borderColor: '#6a816d', backgroundColor: '#f1f5ef', transform: [{ scale: 0.98 }] },
  appIcon: { width: 52, height: 52, borderRadius: 15, backgroundColor: '#e9eee8', alignItems: 'center', justifyContent: 'center', marginBottom: 13 },
  appIconImage: { width: 48, height: 48, borderRadius: 12 },
  appIconGlyph: { color: '#52705a', fontSize: 23, fontWeight: '800' },
  appName: { width: '100%', color: '#344036', fontSize: 14, fontWeight: '700' },
  appPackage: { marginTop: 4, color: '#8a938b', fontSize: 9 },
  appPrice: { marginTop: 10, color: '#55705a', fontSize: 10, fontWeight: '700' },
  rentalStartButton: { alignSelf: 'flex-start', paddingHorizontal: 22, paddingVertical: 15, marginBottom: 18, borderRadius: 10, backgroundColor: '#293b32' },
  noticeCard: { padding: 20, borderRadius: 13, backgroundColor: '#fff', borderWidth: 1, borderColor: '#e6e9e3' },
  noticeTitle: { color: '#354239', fontSize: 14, fontWeight: '700' },
  noticeCopy: { marginTop: 6, color: '#7c857e', fontSize: 11, lineHeight: 18 },
  howItWorks: { marginTop: 22, paddingHorizontal: 16, paddingVertical: 14, borderWidth: 1, borderColor: '#e6e9e3', borderRadius: 12, backgroundColor: 'rgba(255,255,255,0.65)', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10 },
  howNumber: { color: '#ed7856', fontSize: 10, fontWeight: '800' },
  howLabel: { color: '#59635b', fontSize: 10, fontWeight: '600' },
  howDivider: { width: 1, height: 20, marginHorizontal: 9, backgroundColor: '#e1e4de' },
  contentPage: { flex: 1, width: '100%', maxWidth: 900, alignSelf: 'center', justifyContent: 'center' },
  secondaryButton: { paddingHorizontal: 14, paddingVertical: 10, borderRadius: 9, borderWidth: 1, borderColor: '#dfe3dc', backgroundColor: '#fff' },
  secondaryButtonText: { color: '#4f5a52', fontSize: 10, fontWeight: '700' },
  coinPanel: { padding: 24, borderRadius: 15, borderWidth: 1, borderColor: '#e7e9e4', backgroundColor: '#fff' },
  coinPanelTop: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between' },
  coinPanelEyebrow: { color: '#888f89', fontSize: 9, letterSpacing: 1.2, fontWeight: '700' },
  totalPrice: { marginTop: 4, color: '#293b32', fontSize: 29, fontWeight: '800' },
  coinStatus: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  coinStatusText: { color: '#8d948d', fontSize: 8, fontWeight: '700' },
  coinConnectionNote: { marginTop: 10, color: '#818982', fontSize: 10, lineHeight: 15 },
  paymentProgress: { marginTop: 20, gap: 9 },
  amountRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  amountLabel: { color: '#818982', fontSize: 10 },
  amountInserted: { color: '#3e5845', fontSize: 12, fontWeight: '700' },
  progressTrack: { height: 8, overflow: 'hidden', borderRadius: 5, backgroundColor: '#edf0eb' },
  progressFill: { height: '100%', borderRadius: 5, backgroundColor: '#6e9472' },
  amountDue: { color: '#df7755', fontSize: 12, fontWeight: '700' },
  coinInstruction: { flexDirection: 'row', alignItems: 'center', marginTop: 20, gap: 12 },
  coinGlyph: { width: 42, height: 42, borderRadius: 21, borderWidth: 2, borderColor: '#e4ad69', alignItems: 'center', justifyContent: 'center', backgroundColor: '#fff9ed' },
  coinGlyphText: { color: '#bc8141', fontSize: 20, fontWeight: '700' },
  coinInstructionCopy: { flex: 1 },
  coinInstructionTitle: { color: '#39443b', fontSize: 12, fontWeight: '700' },
  coinInstructionText: { marginTop: 4, color: '#858d85', fontSize: 10 },
  demoCoins: { marginTop: 19, padding: 12, borderWidth: 1, borderColor: '#f0dfca', borderRadius: 9, backgroundColor: '#fffbf4' },
  demoLabel: { color: '#ac8b66', fontSize: 8, letterSpacing: 0.8, fontWeight: '800' },
  demoCoinButtons: { flexDirection: 'row', gap: 7, marginTop: 9 },
  demoCoinButton: { flex: 1, paddingVertical: 9, alignItems: 'center', borderRadius: 7, borderWidth: 1, borderColor: '#eadcc9', backgroundColor: '#fff' },
  demoCoinText: { color: '#705a40', fontSize: 9, fontWeight: '700' },
  primaryButton: { alignSelf: 'flex-start', paddingHorizontal: 22, paddingVertical: 14, marginTop: 20, borderRadius: 10, backgroundColor: '#293b32' },
  primaryButtonText: { fontSize: 12, color: '#fffdf5', fontWeight: '700' },
  disabledButton: { backgroundColor: '#b9c0b8' },
  centerPage: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 20 },
  ownerPasswordCard: { width: '100%', maxWidth: 460, marginTop: 22, padding: 20, borderRadius: 14, borderWidth: 1, borderColor: '#e6e9e3', backgroundColor: '#fff' },
  ownerPasswordInput: { marginTop: 10, paddingHorizontal: 13, paddingVertical: 12, borderWidth: 1, borderColor: '#dfe4dc', borderRadius: 8, color: '#2c3a30', fontSize: 13 },
  activationDeviceId: { marginTop: 9, color: '#344338', fontSize: 15, fontWeight: '800', letterSpacing: 0.7 },
  activationCodeInput: { minHeight: 86, textAlignVertical: 'top' },
  ownerSecurityHint: { maxWidth: 460, marginTop: 18, color: '#858d85', fontSize: 10, lineHeight: 16, textAlign: 'center' },
  rentalPage: { width: '100%', maxWidth: 1000, alignSelf: 'center', alignItems: 'flex-start', paddingBottom: 24 },
  rentalAppGrid: { marginTop: 18 },
  rentalAppCard: { width: 150, minHeight: 135, padding: 15, borderRadius: 14, borderWidth: 1, borderColor: '#e6e9e3', backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center', gap: 10 },
  rentalAppIcon: { width: 58, height: 58, borderRadius: 15 },
  rentalLiveBadge: { flexDirection: 'row', alignItems: 'center', gap: 7, paddingHorizontal: 10, paddingVertical: 7, borderRadius: 20, backgroundColor: '#e2eee3' },
  rentalLiveDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: '#60a56c' },
  rentalLiveText: { color: '#55785c', fontSize: 8, letterSpacing: 0.8, fontWeight: '800' },
  appIconLarge: { width: 76, height: 76, borderRadius: 22, backgroundColor: '#e9eee8', alignItems: 'center', justifyContent: 'center', marginVertical: 18 },
  appIconGlyphLarge: { color: '#52705a', fontSize: 32, fontWeight: '800' },
  activeTitle: { marginTop: 9, color: '#28352d', fontSize: 38, fontWeight: '700' },
  timerCard: { alignItems: 'center', marginTop: 18, paddingHorizontal: 22, paddingVertical: 15, borderRadius: 11, backgroundColor: '#fff', borderWidth: 1, borderColor: '#e4e8e1' },
  timerLabel: { color: '#8a938b', fontSize: 8, letterSpacing: 1.1, fontWeight: '800' },
  timerValue: { marginTop: 3, color: '#293b32', fontSize: 32, letterSpacing: 1.2, fontWeight: '700' },
  timerFootnote: { marginTop: 9, color: '#a08269', fontSize: 9 },
  expiredTitle: { marginTop: 7, color: '#29372f', fontSize: 39, letterSpacing: -1.3, fontWeight: '700' },
  adminLayout: { flex: 1, minHeight: 0, flexDirection: 'row', backgroundColor: '#f4f5f1', borderRadius: 14, overflow: 'hidden' },
  adminLayoutCompact: { flexDirection: 'column' },
  adminSidebar: { width: 235, paddingHorizontal: 13, paddingTop: 18, paddingBottom: 12, borderRightWidth: 1, borderRightColor: '#e6e9e3', backgroundColor: '#fff' },
  adminSidebarCompact: { width: '100%', paddingHorizontal: 8, paddingTop: 6, paddingBottom: 5, borderRightWidth: 0, borderBottomWidth: 1, borderBottomColor: '#e6e9e3' },
  adminSidebarHeading: { paddingHorizontal: 11, paddingBottom: 20 },
  adminSidebarEyebrow: { color: '#e17452', fontSize: 8, letterSpacing: 1.5, fontWeight: '900' },
  adminSidebarTitle: { marginTop: 7, color: '#28352d', fontSize: 17, fontWeight: '800' },
  adminSidebarSubtitle: { marginTop: 3, color: '#8a938b', fontSize: 10 },
  adminSidebarNavigation: { flex: 1 },
  adminSidebarNavigationCompact: { flex: 0, height: 46 },
  adminNavigation: { flexGrow: 1, gap: 5 },
  adminNavigationCompact: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 2 },
  adminNavItem: { minHeight: 56, paddingHorizontal: 10, paddingVertical: 8, flexDirection: 'row', alignItems: 'center', borderRadius: 9, gap: 10 },
  adminNavItemCompact: { minHeight: 42, paddingHorizontal: 11, paddingVertical: 6 },
  adminNavItemActive: { backgroundColor: '#f1f4ef' },
  adminNavIcon: { width: 28, height: 28, textAlign: 'center', textAlignVertical: 'center', borderRadius: 8, overflow: 'hidden', backgroundColor: '#f4f5f1', color: '#77847a', fontSize: 15, fontWeight: '700' },
  adminNavIconActive: { backgroundColor: '#fcece6', color: '#d86443' },
  adminNavCopy: { flex: 1 },
  adminNavLabel: { color: '#576359', fontSize: 11, fontWeight: '700' },
  adminNavLabelActive: { color: '#2e3e33' },
  adminNavDescription: { marginTop: 2, color: '#9aa29b', fontSize: 8 },
  adminNavActiveMark: { width: 4, height: 23, borderRadius: 2, backgroundColor: '#ed7856' },
  adminSidebarFooter: { minHeight: 52, marginTop: 15, paddingHorizontal: 10, paddingTop: 12, flexDirection: 'row', alignItems: 'center', borderTopWidth: 1, borderTopColor: '#eef0ec', gap: 9 },
  adminOwnerDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: '#d59a4c' },
  adminOwnerDotActive: { backgroundColor: '#5f9b68' },
  adminSidebarFooterCopy: { flex: 1 },
  adminSidebarFooterTitle: { color: '#556258', fontSize: 9, fontWeight: '800' },
  adminSidebarFooterDetail: { marginTop: 3, color: '#969e96', fontSize: 8 },
  adminWorkspace: { flex: 1, minWidth: 0 },
  adminWorkspaceContent: { alignSelf: 'stretch', maxWidth: '100%', paddingHorizontal: 22, paddingTop: 19 },
  adminPageHeadingCompact: { flexDirection: 'column', alignItems: 'stretch', gap: 12 },
  adminPageHeadingCopy: { flex: 1 },
  adminHeadingActions: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  adminHeadingActionsCompact: { alignSelf: 'flex-end' },
  adminOverviewGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 11 },
  adminOverviewCard: { minWidth: 155, flex: 1, padding: 15, borderWidth: 1, borderColor: '#e6e9e3', borderRadius: 12, backgroundColor: '#fff' },
  adminOverviewLabel: { color: '#929b93', fontSize: 8, letterSpacing: 1, fontWeight: '800' },
  adminOverviewValue: { marginTop: 9, color: '#344338', fontSize: 17, fontWeight: '800' },
  adminOverviewDetail: { marginTop: 4, color: '#8a938b', fontSize: 9, lineHeight: 14 },
  adminOverviewLinks: { marginTop: 20, padding: 15, borderWidth: 1, borderColor: '#e6e9e3', borderRadius: 12, backgroundColor: '#fff' },
  adminOverviewSectionTitle: { marginBottom: 8, color: '#566158', fontSize: 9, letterSpacing: 1, fontWeight: '800' },
  adminOverviewLink: { minHeight: 56, paddingVertical: 8, flexDirection: 'row', alignItems: 'center', borderTopWidth: 1, borderTopColor: '#eef0ec', gap: 10 },
  adminOverviewLinkIcon: { width: 28, height: 28, textAlign: 'center', textAlignVertical: 'center', borderRadius: 8, backgroundColor: '#fcece6', color: '#d86443', fontSize: 14, fontWeight: '700' },
  adminOverviewLinkCopy: { flex: 1 },
  adminOverviewLinkTitle: { color: '#414d44', fontSize: 10, fontWeight: '700' },
  adminOverviewLinkDescription: { marginTop: 2, color: '#879087', fontSize: 8 },
  adminOverviewArrow: { color: '#d86443', fontSize: 22 },
  adminPage: { width: '100%', maxWidth: 1000, alignSelf: 'center', paddingBottom: 25 },
  adminCard: { padding: 18, borderRadius: 13, backgroundColor: '#fff', borderWidth: 1, borderColor: '#e6e9e3', marginBottom: 13 },
  adminCardHeading: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 12, marginBottom: 12 },
  adminSectionTitle: { color: '#566158', fontSize: 9, letterSpacing: 1, fontWeight: '800' },
  adminHint: { marginTop: 5, color: '#969e96', fontSize: 9 },
  wifiCurrentName: { color: '#354239', fontSize: 17, fontWeight: '800' },
  wifiStatusDetails: { flexDirection: 'row', flexWrap: 'wrap', gap: 14, marginTop: 7 },
  wifiStatusDetail: { color: '#7c857e', fontSize: 10 },
  wifiPrivacyNote: { marginTop: 8, color: '#817a6d', fontSize: 9, lineHeight: 14 },
  wifiNetworkRow: { minHeight: 57, paddingHorizontal: 10, paddingVertical: 9, flexDirection: 'row', alignItems: 'center', borderTopWidth: 1, borderTopColor: '#eef0ec', gap: 10 },
  wifiNetworkRowSelected: { borderRadius: 8, borderTopColor: 'transparent', backgroundColor: '#f1f5ef' },
  wifiNetworkCopy: { flex: 1 },
  wifiNetworkName: { color: '#434e46', fontSize: 11, fontWeight: '700' },
  wifiNetworkDetail: { marginTop: 4, color: '#929a92', fontSize: 9 },
  wifiNetworkArrow: { color: '#d86443', fontSize: 18, fontWeight: '700' },
  wifiConnectPanel: { padding: 12, marginTop: 12, borderRadius: 9, backgroundColor: '#f5f7f3' },
  wifiPasswordInput: { marginTop: 10, paddingHorizontal: 11, paddingVertical: 10, borderWidth: 1, borderColor: '#dfe4dc', borderRadius: 8, backgroundColor: '#fff', color: '#2c3a30', fontSize: 11 },
  wifiConnectButton: { alignSelf: 'flex-start', marginTop: 11 },
  wifiSuccessMessage: { marginTop: 8, color: '#52845a', fontSize: 10, lineHeight: 15 },
  ownerControlRow: { minHeight: 58, paddingVertical: 8, flexDirection: 'row', alignItems: 'center', borderTopWidth: 1, borderTopColor: '#eef0ec', gap: 12 },
  ownerControlCopy: { flex: 1 },
  permissionAction: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12, borderTopWidth: 1, borderTopColor: '#eef0ec' },
  dangerButton: { minHeight: 43, marginTop: 14, paddingHorizontal: 14, borderRadius: 9, borderWidth: 1, borderColor: '#edc7bf', backgroundColor: '#fff5f2', alignItems: 'center', justifyContent: 'center' },
  dangerButtonText: { color: '#a84435', fontSize: 10, fontWeight: '800' },
  diagnosticsHeadingCopy: { flex: 1 },
  diagnosticsSubheading: { marginTop: 17, marginBottom: 6, color: '#778178', fontSize: 8, letterSpacing: 1, fontWeight: '800' },
  diagnosticRow: { minHeight: 54, paddingVertical: 8, flexDirection: 'row', alignItems: 'center', borderTopWidth: 1, borderTopColor: '#eef0ec', gap: 9 },
  diagnosticStateDot: { width: 8, height: 8, borderRadius: 4 },
  diagnosticStateGood: { backgroundColor: '#5f9b68' },
  diagnosticStateWarning: { backgroundColor: '#d59a4c' },
  diagnosticRowCopy: { flex: 1 },
  diagnosticLabel: { color: '#414d44', fontSize: 10, fontWeight: '700' },
  diagnosticDetail: { marginTop: 3, color: '#879087', fontSize: 9, lineHeight: 14 },
  diagnosticStateText: { fontSize: 8, letterSpacing: 0.5, fontWeight: '800' },
  diagnosticGoodText: { color: '#52845a' },
  diagnosticWarningText: { color: '#ae7630' },
  diagnosticGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  diagnosticDetailCell: { width: '48%', minWidth: 140, flexGrow: 1, padding: 10, borderRadius: 8, backgroundColor: '#f5f7f3' },
  diagnosticDetailLabel: { color: '#879087', fontSize: 8, fontWeight: '600' },
  diagnosticDetailValue: { marginTop: 4, color: '#38453b', fontSize: 10, fontWeight: '700' },
  recommendationBox: { padding: 11, borderRadius: 9, backgroundColor: '#fffaf2', borderWidth: 1, borderColor: '#f0e2ce', gap: 7 },
  recommendationText: { color: '#766c5e', fontSize: 9, lineHeight: 15 },
  diagnosticsPrivacyNote: { marginTop: 3, color: '#98938a', fontSize: 8, lineHeight: 13 },
  adminRatesHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 12, marginTop: 8, marginBottom: 10 },
  adminRateRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 12, padding: 12, marginBottom: 8, borderRadius: 10, borderWidth: 1, borderColor: '#e6e9e3', backgroundColor: '#fff' },
  adminRateField: { flex: 1 },
  kioskSetupCard: { padding: 15, marginTop: 8, borderRadius: 10, borderWidth: 1, borderColor: '#e6e9e3', backgroundColor: '#fff' },
  wallpaperActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 12 },
  wallpaperSelected: { marginTop: 10, color: '#536359', fontSize: 10, fontWeight: '700' },
  wallpaperMessage: { marginTop: 7, color: '#5b765e', fontSize: 10, lineHeight: 15 },
  logoPreview: { width: 112, height: 72, marginTop: 12, borderRadius: 10, backgroundColor: '#f4f5f1' },
  displayNameInput: { marginTop: 12, marginBottom: 10, paddingHorizontal: 12, paddingVertical: 10, borderWidth: 1, borderColor: '#dfe4dc', borderRadius: 8, color: '#2c3a30', fontSize: 11 },
  adminUpdateReady: { gap: 8, marginTop: 12, padding: 14, borderRadius: 12, borderWidth: 1, borderColor: '#ead6bd', backgroundColor: '#fffaf3' },
  emptyAppsCopy: { paddingVertical: 15, color: '#818982', fontSize: 11, lineHeight: 18 },
  installedAppRow: { minHeight: 57, paddingHorizontal: 8, paddingVertical: 8, flexDirection: 'row', alignItems: 'center', borderTopWidth: 1, borderTopColor: '#eef0ec', gap: 10 },
  appIconSmall: { width: 35, height: 35, borderRadius: 10, backgroundColor: '#e9eee8', alignItems: 'center', justifyContent: 'center' },
  appIconGlyphSmall: { color: '#52705a', fontSize: 15, fontWeight: '800' },
  appIconSmallImage: { width: 35, height: 35, borderRadius: 10 },
  installedAppCopy: { flex: 1 },
  installedAppName: { color: '#434e46', fontSize: 10, fontWeight: '700' },
  installedAppPackage: { marginTop: 3, color: '#929a92', fontSize: 8 },
  appToggle: { width: 38, height: 22, padding: 3, borderRadius: 12, backgroundColor: '#cbd0ca', justifyContent: 'center' },
  appToggleActive: { backgroundColor: '#5c8b62', alignItems: 'flex-end' },
  appToggleKnob: { width: 16, height: 16, borderRadius: 8, backgroundColor: '#fff' },
  appToggleKnobActive: { backgroundColor: '#fff' },
  priceInputWrap: { flexDirection: 'row', alignItems: 'center', marginTop: 13, borderWidth: 1, borderColor: '#dfe4dc', borderRadius: 8, paddingHorizontal: 12 },
  priceInputCurrency: { color: '#536359', fontSize: 17, fontWeight: '700' },
  priceInput: { flex: 1, paddingVertical: 10, paddingHorizontal: 8, color: '#2c3a30', fontSize: 16, fontWeight: '700' },
  settingsError: { marginTop: 8, color: '#b64032', fontSize: 10 },
  hardwareNotice: { marginTop: 16, padding: 13, borderWidth: 1, borderColor: '#ecdcc6', borderRadius: 10, backgroundColor: '#fffaf2' },
  hardwareNoticeText: { color: '#8c8376', fontSize: 9, lineHeight: 15 },
  footer: { minHeight: 37, paddingHorizontal: 28, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', backgroundColor: '#fff', borderTopWidth: 1, borderTopColor: '#e8eae5' },
  footerLeft: { color: '#a0a69f', fontSize: 8, letterSpacing: 1, fontWeight: '700' },
  footerRight: { color: '#a0a69f', fontSize: 8, letterSpacing: 0.7, fontWeight: '700' },
  footerOffline: { color: '#bd9160' },
  footerConnected: { color: '#65a66e' },
});
