import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Blocks,
  Code2,
  Compass,
  Layers,
  LogOut,
  Menu,
  Moon,
  Search,
  Shield,
  Smartphone,
  Sun,
  Wallet,
  X,
} from 'lucide-react';
import type {
  Checkpoint,
  MovePackage,
  MoveTemplate,
  NebulaObject,
  NebulaTransaction,
  NetworkId,
  NetworkMetrics,
  SearchResult,
  ValidatorInfo,
  WalletAccount,
} from './shared/nebulaTypes';
import { EntityInspector, type InspectorTarget } from './components/EntityInspector';
import { OverviewView } from './components/OverviewView';
import { ExplorerView } from './components/ExplorerView';
import { MoveStudioView } from './components/MoveStudioView';
import { PtbBuilderView } from './components/PtbBuilderView';
import { WalletFaucetView } from './components/WalletFaucetView';
import { AdminConsoleView } from './components/AdminConsoleView';
import { LightNodeView } from './components/LightNodeView';
import { PWAInstallButton } from './components/PWAInstallButton';
import { OfflineIndicator } from './components/OfflineIndicator';
import { useFirebase } from './contexts/FirebaseContext';
import { recordCloudTransaction, upsertCloudWallet } from './utils/firestoreSync';
import { formatNeb, truncateHex } from './utils/format';
import {
  generateBrowserEd25519Wallet,
  getLocalWallets,
  getStoredActiveAddress,
  hasLocalSigningKey,
  importBrowserEd25519Wallet,
  initBrowserKeystore,
  setStoredActiveAddress,
} from './utils/webCryptoWallet';

type NavTab = 'overview' | 'explorer' | 'studio' | 'ptb' | 'wallet' | 'lightnode' | 'admin';

const NAV_ITEMS: { id: NavTab; label: string; icon: typeof Compass }[] = [
  { id: 'overview', label: 'Overview', icon: Compass },
  { id: 'explorer', label: 'Explorer', icon: Blocks },
  { id: 'studio', label: 'Move Studio', icon: Code2 },
  { id: 'ptb', label: 'PTB Builder', icon: Layers },
  { id: 'wallet', label: 'Wallet & Faucet', icon: Wallet },
  { id: 'lightnode', label: 'Light Node & Peers', icon: Smartphone },
  { id: 'admin', label: 'Admin Console', icon: Shield },
];

export default function App() {
  const [network, setNetwork] = useState<NetworkId>('testnet');
  const [activeTab, setActiveTab] = useState<NavTab>('overview');
  const [darkMode, setDarkMode] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [metrics, setMetrics] = useState<NetworkMetrics | null>(null);
  const [checkpoints, setCheckpoints] = useState<Checkpoint[]>([]);
  const [transactions, setTransactions] = useState<NebulaTransaction[]>([]);
  const [objects, setObjects] = useState<NebulaObject[]>([]);
  const [packages, setPackages] = useState<MovePackage[]>([]);
  const [validators, setValidators] = useState<ValidatorInfo[]>([]);
  const [templates, setTemplates] = useState<MoveTemplate[]>([]);

  const [directoryWallets, setDirectoryWallets] = useState<WalletAccount[]>([]);
  const [myWallets, setMyWallets] = useState<WalletAccount[]>([]);
  const [activeAddress, setActiveAddress] = useState<string>('');
  const [selectedPackageId, setSelectedPackageId] = useState<string | null>(null);
  const [inspectorTarget, setInspectorTarget] = useState<InspectorTarget | null>(null);
  const [adminToken, setAdminToken] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<SearchResult[]>([]);
  const [searchOpen, setSearchOpen] = useState(false);

  const [faucetBusy, setFaucetBusy] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const { user, authBusy, authError, cloudWallets, signInWithGoogle, signOutUser } = useFirebase();

  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
  }, [darkMode]);

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
    setTimeout(() => {
      setToastMessage((cur) => (cur === msg ? null : cur));
    }, 3500);
  }, []);

  const loadWallets = useCallback(async () => {
    const res = await fetch('/api/wallets');
    const serverAccounts: WalletAccount[] = res.ok ? (await res.json()).accounts || [] : [];
    await initBrowserKeystore(serverAccounts);
    const refreshRes = await fetch('/api/wallets');
    const finalAccounts: WalletAccount[] = refreshRes.ok
      ? (await refreshRes.json()).accounts || serverAccounts
      : serverAccounts;
    const syncedLocals = await getLocalWallets(finalAccounts);

    setDirectoryWallets(finalAccounts);
    setMyWallets(syncedLocals);

    const storedAddr = getStoredActiveAddress().toLowerCase();
    const validMatch = syncedLocals.find((w) => w.address.toLowerCase() === storedAddr);
    if (validMatch) {
      setActiveAddress(validMatch.address);
    } else {
      setActiveAddress('');
      if (storedAddr) {
        setStoredActiveAddress(null);
      }
    }
  }, []);

  const loadTemplates = useCallback(async () => {
    const res = await fetch('/api/templates');
    if (res.ok) {
      setTemplates(await res.json());
    }
  }, []);

  const loadNetworkData = useCallback(async (targetNet: NetworkId) => {
    const [overviewRes, objectsRes] = await Promise.all([
      fetch(`/api/${targetNet}/overview`),
      fetch(`/api/${targetNet}/objects`),
    ]);
    if (overviewRes.ok) {
      const data = await overviewRes.json();
      setMetrics(data.metrics);
      setCheckpoints(data.checkpoints);
      setTransactions(data.transactions);
      setValidators(data.validators);
      setPackages(data.packages);
    }
    if (objectsRes.ok) {
      setObjects(await objectsRes.json());
    }
  }, []);

  useEffect(() => {
    loadWallets();
    loadTemplates();
  }, [loadWallets, loadTemplates]);

  useEffect(() => {
    setSelectedPackageId(null);
    loadNetworkData(network);
    const interval = setInterval(() => {
      loadNetworkData(network);
    }, 5000);
    return () => clearInterval(interval);
  }, [network, loadNetworkData]);

  useEffect(() => {
    const q = searchQuery.trim();
    if (!q) {
      setSearchResults([]);
      return;
    }
    const timer = setTimeout(async () => {
      const res = await fetch(`/api/${network}/search?q=${encodeURIComponent(q)}`);
      if (res.ok) {
        setSearchResults(await res.json());
      }
    }, 140);
    return () => clearTimeout(timer);
  }, [network, searchQuery]);

  const activeWallet = useMemo(
    () =>
      myWallets.find((w) => w.address.toLowerCase() === activeAddress.toLowerCase()) || null,
    [myWallets, activeAddress]
  );

  const mergedDirectoryWallets = useMemo(() => {
    const map = new Map<string, WalletAccount>();
    for (const w of directoryWallets) {
      map.set(w.address.toLowerCase(), w);
    }
    for (const cw of cloudWallets) {
      const key = cw.address.toLowerCase();
      if (!map.has(key)) {
        map.set(key, cw);
      }
    }
    return Array.from(map.values());
  }, [directoryWallets, cloudWallets]);

  const activeBalanceMist = useMemo(() => {
    if (!activeWallet) return 0;
    return objects
      .filter(
        (o) =>
          o.type === '0x2::coin::Coin<0x2::neb::NEB>' &&
          o.owner.kind === 'AddressOwner' &&
          o.owner.address.toLowerCase() === activeWallet.address.toLowerCase()
      )
      .reduce((sum, c) => sum + Number(c.fields.balance || 0), 0);
  }, [objects, activeWallet]);

  const handleSwitchWallet = async (address: string) => {
    if (!hasLocalSigningKey(address)) {
      showToast('Signing key for this address is not stored on this device.');
      return;
    }
    setStoredActiveAddress(address);
    setActiveAddress(address);
  };

  const handleDisconnectWallet = () => {
    setStoredActiveAddress(null);
    setActiveAddress('');
    showToast('Wallet disconnected on this device.');
  };

  const handleCreateWallet = async (label: string) => {
    const walletLabel = label.trim() || `My Wallet ${myWallets.length + 1}`;
    const { publicKeyHex } = await generateBrowserEd25519Wallet(walletLabel);
    const res = await fetch('/api/wallets/register-browser', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        label: walletLabel,
        publicKeyHex,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || 'Failed to register device wallet');
    }
    const acct = data as WalletAccount;
    if (user && user.emailVerified) {
      void upsertCloudWallet({
        ownerUid: user.uid,
        address: acct.address,
        label: acct.label,
        publicKeyHex: acct.publicKeyHex,
        isPublic: true,
      }).catch((err) => showToast(err instanceof Error ? err.message : 'Cloud wallet sync failed'));
    }
    setStoredActiveAddress(acct.address);
    await loadWallets();
    setActiveAddress(acct.address);
    await loadNetworkData(network);
    showToast(`Created private Ed25519 wallet ${acct.label}`);
  };

  const handleImportWallet = async (secretKeyHex: string, label: string) => {
    const walletLabel = label.trim() || `Imported Wallet ${myWallets.length + 1}`;
    const { publicKeyHex } = await importBrowserEd25519Wallet(secretKeyHex, walletLabel);
    const res = await fetch('/api/wallets/register-browser', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        label: walletLabel,
        publicKeyHex,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || 'Failed to register imported wallet');
    }
    const acct = data as WalletAccount;
    if (user && user.emailVerified) {
      void upsertCloudWallet({
        ownerUid: user.uid,
        address: acct.address,
        label: acct.label,
        publicKeyHex: acct.publicKeyHex,
        isPublic: true,
      }).catch((err) => showToast(err instanceof Error ? err.message : 'Cloud wallet sync failed'));
    }
    setStoredActiveAddress(acct.address);
    await loadWallets();
    setActiveAddress(acct.address);
    await loadNetworkData(network);
    showToast(`Imported wallet ${truncateHex(acct.address, 8, 6)} to this device`);
  };

  const handleRequestFaucet = async (address: string, amountNeb = 10): Promise<NebulaTransaction> => {
    const res = await fetch(`/api/${network}/faucet`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ address, amountNeb }),
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || 'Faucet request failed');
    }
    await loadNetworkData(network);
    return data as NebulaTransaction;
  };

  const handleQuickFaucet = async () => {
    if (!activeWallet) {
      setActiveTab('wallet');
      return;
    }
    if (network === 'mainnet') {
      setActiveTab('wallet');
      return;
    }
    setFaucetBusy(true);
    try {
      await handleRequestFaucet(activeWallet.address, 10);
      showToast(`Minted 10 ${network} NEB to ${activeWallet.label}`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Faucet failed');
    } finally {
      setFaucetBusy(false);
    }
  };

  const handleTxExecuted = async (tx: NebulaTransaction) => {
    if (user && user.emailVerified && /^0x[0-9a-f]{64}$/i.test(tx.sender)) {
      void recordCloudTransaction({
        ownerUid: user.uid,
        digest: tx.digest,
        network: tx.network,
        sender: tx.sender,
        kind: tx.kind,
        status: tx.status,
        checkpoint: tx.checkpoint,
      }).catch(() => undefined);
    }
    await loadNetworkData(network);
  };

  const handleOpenInStudio = (pkgId: string) => {
    setSelectedPackageId(pkgId);
    setInspectorTarget(null);
    setActiveTab('studio');
  };

  const activeNavItem = NAV_ITEMS.find((n) => n.id === activeTab)!;

  return (
    <div className="min-h-screen flex bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      {/* Mobile Sidebar Backdrop */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-30 bg-slate-950/40 lg:hidden"
          onClick={() => setMobileMenuOpen(false)}
        />
      )}

      {/* Workspace Sidebar */}
      <aside
        className={`fixed lg:sticky top-0 left-0 z-40 h-screen w-64 shrink-0 bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 flex flex-col justify-between transition-transform duration-200 ${
          mobileMenuOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'
        }`}
      >
        <div className="p-5 space-y-6">
          {/* Brand Wordmark */}
          <div className="flex items-center justify-between">
            <button
              type="button"
              onClick={() => setActiveTab('overview')}
              className="text-xl font-bold tracking-tight font-display text-slate-900 dark:text-slate-100 whitespace-nowrap shrink-0 cursor-pointer"
            >
              Nebula
            </button>
            <button
              type="button"
              onClick={() => setMobileMenuOpen(false)}
              className="p-1.5 text-slate-500 lg:hidden cursor-pointer"
              aria-label="Close navigation"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Network Switcher */}
          <div className="space-y-1.5">
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Network Environment
            </div>
            <div className="grid grid-cols-3 gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
              {(['mainnet', 'testnet', 'devnet'] as NetworkId[]).map((net) => (
                <button
                  key={net}
                  type="button"
                  onClick={() => setNetwork(net)}
                  className={`py-1.5 text-xs font-medium rounded-md capitalize transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    network === net
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  {net}
                </button>
              ))}
            </div>
          </div>

          {/* Primary Navigation */}
          <nav className="space-y-1">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setActiveTab(item.id);
                    setMobileMenuOpen(false);
                  }}
                  className={`w-full flex items-center gap-3 px-3 py-2.5 text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    isActive
                      ? 'bg-sky-50 dark:bg-sky-950/50 text-sky-700 dark:text-sky-300'
                      : 'text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>
        </div>

        {/* Active Signer & Firebase Account Footer Card */}
        <div className="p-4 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
          {activeWallet ? (
            <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 space-y-2">
              <div className="flex items-start justify-between gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab('wallet');
                    setMobileMenuOpen(false);
                  }}
                  className="text-left min-w-0 flex-1 cursor-pointer"
                >
                  <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                    {activeWallet.label}
                  </div>
                  <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                    {truncateHex(activeWallet.address, 8, 6)}
                  </div>
                  <div className="text-xs font-mono font-semibold text-sky-600 dark:text-sky-400 mt-1.5 tabular-nums">
                    {formatNeb(activeBalanceMist)} NEB
                  </div>
                </button>
                <button
                  type="button"
                  onClick={handleDisconnectWallet}
                  title="Disconnect wallet"
                  aria-label="Disconnect wallet"
                  className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-red-600 dark:text-slate-400 dark:hover:text-red-400 transition-colors cursor-pointer shrink-0"
                >
                  <LogOut className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ) : (
            <div className="p-3 rounded-lg border border-dashed border-slate-200 dark:border-slate-800 space-y-2">
              <div className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Wallet Disconnected
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                Create or connect a private Ed25519 key on this device.
              </div>
              <button
                type="button"
                onClick={() => {
                  setActiveTab('wallet');
                  setMobileMenuOpen(false);
                }}
                className="w-full py-1.5 px-3 text-xs font-medium bg-sky-600 text-white rounded-md hover:bg-sky-700 transition-colors cursor-pointer whitespace-nowrap"
              >
                Connect Wallet
              </button>
            </div>
          )}

          {/* Firebase Google Sync Session */}
          <div className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60">
            {user ? (
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-[11px] font-medium text-slate-800 dark:text-slate-200 truncate">
                    {user.displayName || user.email}
                  </div>
                  <div className="text-[10px] text-emerald-600 dark:text-emerald-400">
                    Firebase Cloud Synced
                  </div>
                </div>
                <button
                  type="button"
                  disabled={authBusy}
                  onClick={signOutUser}
                  className="text-[11px] font-medium text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 cursor-pointer whitespace-nowrap shrink-0"
                >
                  Sign Out
                </button>
              </div>
            ) : (
              <button
                type="button"
                disabled={authBusy}
                onClick={signInWithGoogle}
                className="w-full text-left text-[11px] font-medium text-sky-600 dark:text-sky-400 hover:underline cursor-pointer disabled:opacity-50"
              >
                {authBusy ? 'Signing in...' : 'Sign in with Google (Cloud Sync)'}
              </button>
            )}
            {authError && (
              <div className="text-[10px] text-red-600 dark:text-red-400 mt-1 truncate">
                {authError}
              </div>
            )}
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Bar */}
        <header className="sticky top-0 z-20 h-16 px-4 sm:px-8 bg-white/95 dark:bg-slate-900/95 backdrop-blur border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="p-2 -ml-2 text-slate-600 dark:text-slate-300 lg:hidden cursor-pointer"
              aria-label="Open menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="text-sm text-slate-500 dark:text-slate-400 truncate">
              <span>Nebula</span>
              <span className="mx-2">/</span>
              <span className="capitalize">{network}</span>
              <span className="mx-2">/</span>
              <span className="font-semibold text-slate-900 dark:text-slate-100">
                {activeNavItem.label}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {/* Global Search */}
            <div className="relative hidden md:block w-72 lg:w-80">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onFocus={() => setSearchOpen(true)}
                onBlur={() => setTimeout(() => setSearchOpen(false), 180)}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setSearchOpen(true);
                }}
                placeholder="Search digest, 0x object, package, checkpoint..."
                className="w-full pl-9 pr-3 py-1.5 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-sky-500/40"
              />
              {searchOpen && searchQuery.trim() && (
                <div className="absolute left-0 right-0 mt-1.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-lg overflow-hidden z-50">
                  {searchResults.length === 0 ? (
                    <div className="px-4 py-3 text-xs text-slate-500 dark:text-slate-400">
                      No matching entities on {network}.
                    </div>
                  ) : (
                    <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-80 overflow-y-auto">
                      {searchResults.map((res) => (
                        <button
                          key={`${res.kind}:${res.id}`}
                          type="button"
                          onMouseDown={() => {
                            setInspectorTarget({ kind: res.kind, id: res.id });
                            setSearchOpen(false);
                          }}
                          className="w-full px-4 py-2.5 text-left hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors cursor-pointer"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-mono font-medium text-sky-600 dark:text-sky-400 truncate">
                              {res.title}
                            </span>
                            <span className="text-[11px] capitalize text-slate-400 shrink-0">
                              {res.kind}
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                            {res.subtitle}
                          </div>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            <PWAInstallButton />

            <button
              type="button"
              onClick={() => setDarkMode((d) => !d)}
              className="p-2 rounded-lg border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
              aria-label="Toggle color theme"
            >
              {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>

            <button
              type="button"
              onClick={handleQuickFaucet}
              disabled={faucetBusy}
              className="px-4 py-2 text-xs font-medium bg-sky-600 text-white rounded-lg hover:bg-sky-700 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
            >
              {!activeWallet
                ? 'Connect Wallet'
                : network === 'mainnet'
                  ? 'Manage Wallet'
                  : faucetBusy
                    ? 'Minting...'
                    : 'Request 10 NEB'}
            </button>
          </div>
        </header>

        {/* Main Viewport */}
        <main className="flex-1 p-4 sm:p-8 max-w-[1440px] w-full mx-auto">
          {toastMessage && (
            <div className="mb-6 px-4 py-3 rounded-lg border border-sky-200 dark:border-sky-900 bg-sky-50 dark:bg-sky-950/40 text-xs font-medium text-sky-800 dark:text-sky-200 flex items-center justify-between">
              <span>{toastMessage}</span>
              <button
                type="button"
                onClick={() => setToastMessage(null)}
                className="text-sky-600 dark:text-sky-400 hover:underline cursor-pointer"
              >
                Dismiss
              </button>
            </div>
          )}

          {activeTab === 'overview' && (
            <OverviewView
              metrics={metrics}
              checkpoints={checkpoints}
              transactions={transactions}
              packages={packages}
              onInspect={setInspectorTarget}
              onNavigateTab={setActiveTab}
            />
          )}

          {activeTab === 'explorer' && (
            <ExplorerView
              transactions={transactions}
              objects={objects}
              packages={packages}
              checkpoints={checkpoints}
              validators={validators}
              onInspect={setInspectorTarget}
              onOpenInStudio={handleOpenInStudio}
            />
          )}

          {activeTab === 'studio' && (
            <MoveStudioView
              network={network}
              templates={templates}
              packages={packages}
              objects={objects}
              activeWallet={activeWallet}
              selectedPackageId={selectedPackageId}
              onSelectPackageId={setSelectedPackageId}
              onTxExecuted={handleTxExecuted}
              onInspect={setInspectorTarget}
              onOpenWalletTab={() => setActiveTab('wallet')}
            />
          )}

          {activeTab === 'ptb' && (
            <PtbBuilderView
              network={network}
              activeWallet={activeWallet}
              wallets={mergedDirectoryWallets}
              objects={objects}
              onTxExecuted={handleTxExecuted}
              onInspect={setInspectorTarget}
              onOpenWalletTab={() => setActiveTab('wallet')}
            />
          )}

          {activeTab === 'wallet' && (
            <WalletFaucetView
              network={network}
              myWallets={myWallets}
              directoryWallets={mergedDirectoryWallets}
              activeWallet={activeWallet}
              objects={objects}
              onSwitchWallet={handleSwitchWallet}
              onDisconnectWallet={handleDisconnectWallet}
              onCreateWallet={handleCreateWallet}
              onImportWallet={handleImportWallet}
              onRequestFaucet={handleRequestFaucet}
              onTxExecuted={handleTxExecuted}
              onInspect={setInspectorTarget}
            />
          )}

          {activeTab === 'lightnode' && (
            <LightNodeView
              network={network}
              activeWallet={activeWallet}
              onTxExecuted={handleTxExecuted}
              onInspect={setInspectorTarget}
              onOpenWalletTab={() => setActiveTab('wallet')}
            />
          )}

          {activeTab === 'admin' && (
            <AdminConsoleView
              network={network}
              adminToken={adminToken}
              onSetAdminToken={setAdminToken}
              onNetworkMutated={() => loadNetworkData(network)}
              onInspect={setInspectorTarget}
            />
          )}
        </main>
      </div>

      <OfflineIndicator />

      {/* Global Slide-over Entity Inspector */}
      <EntityInspector
        network={network}
        target={inspectorTarget}
        onClose={() => setInspectorTarget(null)}
        onNavigate={setInspectorTarget}
        onOpenInStudio={handleOpenInStudio}
      />
    </div>
  );
}
