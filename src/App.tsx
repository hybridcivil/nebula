import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Blocks,
  Code2,
  Compass,
  Layers,
  Menu,
  Moon,
  Search,
  Shield,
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
import { formatNeb, truncateHex } from './utils/format';

type NavTab = 'overview' | 'explorer' | 'studio' | 'ptb' | 'wallet' | 'admin';

const NAV_ITEMS: { id: NavTab; label: string; icon: typeof Compass }[] = [
  { id: 'overview', label: 'Overview', icon: Compass },
  { id: 'explorer', label: 'Explorer', icon: Blocks },
  { id: 'studio', label: 'Move Studio', icon: Code2 },
  { id: 'ptb', label: 'PTB Builder', icon: Layers },
  { id: 'wallet', label: 'Wallet & Faucet', icon: Wallet },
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

  const [wallets, setWallets] = useState<WalletAccount[]>([]);
  const [activeAddress, setActiveAddress] = useState<string>('');
  const [selectedPackageId, setSelectedPackageId] = useState<string | null>(null);
  const [inspectorTarget, setInspectorTarget] = useState<InspectorTarget | null>(null);
  const [adminToken, setAdminToken] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<SearchResult[]>([]);
  const [searchOpen, setSearchOpen] = useState(false);

  const [faucetBusy, setFaucetBusy] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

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
    if (res.ok) {
      const data = await res.json();
      setWallets(data.accounts);
      setActiveAddress(data.activeAddress);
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
    () => wallets.find((w) => w.address === activeAddress) || wallets[0] || null,
    [wallets, activeAddress]
  );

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
    const res = await fetch('/api/wallets/active', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ address }),
    });
    if (res.ok) {
      setActiveAddress(address);
    }
  };

  const handleCreateWallet = async (label: string) => {
    const res = await fetch('/api/wallets', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ label }),
    });
    if (res.ok) {
      const acct = (await res.json()) as WalletAccount;
      await loadWallets();
      await handleSwitchWallet(acct.address);
      await loadNetworkData(network);
      showToast(`Created Ed25519 account ${acct.label}`);
    }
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
    if (!activeWallet) return;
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

  const handleTxExecuted = async (_tx: NebulaTransaction) => {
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

        {/* Active Signer Footer Card */}
        {activeWallet && (
          <div className="p-4 border-t border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setActiveTab('wallet')}
              className="w-full text-left p-3 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors cursor-pointer"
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
          </div>
        )}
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
              {network === 'mainnet'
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
            />
          )}

          {activeTab === 'ptb' && (
            <PtbBuilderView
              network={network}
              activeWallet={activeWallet}
              wallets={wallets}
              objects={objects}
              onTxExecuted={handleTxExecuted}
              onInspect={setInspectorTarget}
            />
          )}

          {activeTab === 'wallet' && (
            <WalletFaucetView
              network={network}
              wallets={wallets}
              activeWallet={activeWallet}
              objects={objects}
              onSwitchWallet={handleSwitchWallet}
              onCreateWallet={handleCreateWallet}
              onRequestFaucet={handleRequestFaucet}
              onTxExecuted={handleTxExecuted}
              onInspect={setInspectorTarget}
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
