import crypto from 'node:crypto';
import type {
  Checkpoint,
  GasSummary,
  LightPeerNode,
  MovePackage,
  NebulaEvent,
  NebulaObject,
  NebulaTransaction,
  NetworkId,
  NetworkMetrics,
  ObjectOwner,
  PtbCommand,
  SearchResult,
  ValidatorInfo,
  ValidatorSignature,
  WalletAccount,
} from '../src/shared/nebulaTypes.ts';
import {
  MOVE_TEMPLATES,
  compileMoveSource,
  extractFunctionBody,
} from './moveEngine.ts';
import { ledgerDb } from './ledgerDb.ts';

export const MIST_PER_NEB = 1_000_000_000;

interface StoredKeypair {
  account: WalletAccount;
  privateKeyPem: string | null;
}

interface NetworkState {
  network: NetworkId;
  chainId: string;
  epoch: number;
  epochStartMs: number;
  epochDurationMs: number;
  checkpointHeight: number;
  dagRound: number;
  totalTransactions: number;
  referenceGasPrice: number;
  faucetAvailable: boolean;
  maxSupplyNeb: number;
  totalSupplyNeb: number;
  totalMintedNeb: number;
  totalBurnedNeb: number;
  objects: Map<string, NebulaObject>;
  packages: Map<string, MovePackage>;
  transactions: NebulaTransaction[];
  checkpoints: Checkpoint[];
  validators: ValidatorInfo[];
  peers: Map<string, LightPeerNode>;
}

function sha256Hex(input: string | Buffer): string {
  return crypto.createHash('sha256').update(input).digest('hex');
}

function makeHexId(seed?: string): string {
  if (seed) {
    return '0x' + sha256Hex(seed);
  }
  return '0x' + crypto.randomBytes(32).toString('hex');
}

function makeDigest(seed?: string): string {
  const bytes = seed
    ? crypto.createHash('sha256').update(seed).digest()
    : crypto.randomBytes(32);
  // Base58-like clean alphanumeric digest (44 chars like Sui)
  const alphabet = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
  let out = '';
  for (let i = 0; i < 44; i++) {
    out += alphabet[bytes[i % bytes.length] % alphabet.length];
  }
  return out;
}

function padSystemId(hexSuffix: string): string {
  return '0x' + hexSuffix.padStart(64, '0');
}

function safeEvalMathAndBool(input: string): number | boolean | undefined {
  const tokens: string[] = [];
  let i = 0;
  while (i < input.length) {
    const ch = input[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    const two = input.slice(i, i + 2);
    if (two === '<=' || two === '>=' || two === '==' || two === '!=' || two === '&&' || two === '||') {
      tokens.push(two);
      i += 2;
      continue;
    }
    if ('+-*/()<>!'.includes(ch)) {
      tokens.push(ch);
      i++;
      continue;
    }
    if (/\d/.test(ch)) {
      let num = '';
      while (i < input.length && /\d/.test(input[i])) {
        num += input[i++];
      }
      tokens.push(num);
      continue;
    }
    if (input.slice(i, i + 4) === 'true' && !/[a-zA-Z0-9_]/.test(input[i + 4] || '')) {
      tokens.push('true');
      i += 4;
      continue;
    }
    if (input.slice(i, i + 5) === 'false' && !/[a-zA-Z0-9_]/.test(input[i + 5] || '')) {
      tokens.push('false');
      i += 5;
      continue;
    }
    return undefined;
  }
  let pos = 0;
  const peek = () => tokens[pos];
  const consume = () => tokens[pos++];

  const parseOr = (): number | boolean => {
    let left = parseAnd();
    while (peek() === '||') {
      consume();
      const right = parseAnd();
      left = Boolean(left) || Boolean(right);
    }
    return left;
  };
  const parseAnd = (): number | boolean => {
    let left = parseCmp();
    while (peek() === '&&') {
      consume();
      const right = parseCmp();
      left = Boolean(left) && Boolean(right);
    }
    return left;
  };
  const parseCmp = (): number | boolean => {
    let left = parseAdd();
    const op = peek();
    if (op === '<' || op === '>' || op === '<=' || op === '>=' || op === '==' || op === '!=') {
      consume();
      const right = parseAdd();
      if (op === '<') return Number(left) < Number(right);
      if (op === '>') return Number(left) > Number(right);
      if (op === '<=') return Number(left) <= Number(right);
      if (op === '>=') return Number(left) >= Number(right);
      if (op === '==') return left === right;
      return left !== right;
    }
    return left;
  };
  const parseAdd = (): number | boolean => {
    let left = parseMul();
    while (peek() === '+' || peek() === '-') {
      const op = consume();
      const right = parseMul();
      left = op === '+' ? Number(left) + Number(right) : Number(left) - Number(right);
    }
    return left;
  };
  const parseMul = (): number | boolean => {
    let left = parseUnary();
    while (peek() === '*' || peek() === '/') {
      const op = consume();
      const right = parseUnary();
      if (op === '*') {
        left = Number(left) * Number(right);
      } else {
        const denom = Number(right);
        if (denom === 0) throw new Error('MoveAbort: Division by zero');
        left = Math.floor(Number(left) / denom);
      }
    }
    return left;
  };
  const parseUnary = (): number | boolean => {
    if (peek() === '!') {
      consume();
      return !Boolean(parseUnary());
    }
    if (peek() === '-') {
      consume();
      return -Number(parseUnary());
    }
    return parsePrimary();
  };
  const parsePrimary = (): number | boolean => {
    const t = consume();
    if (t === '(') {
      const val = parseOr();
      if (consume() !== ')') throw new Error('Unmatched paren');
      return val;
    }
    if (t === 'true') return true;
    if (t === 'false') return false;
    if (t !== undefined && /^\d+$/.test(t)) return Number(t);
    throw new Error('Unexpected token');
  };

  try {
    const result = parseOr();
    if (pos !== tokens.length) return undefined;
    return result;
  } catch {
    return undefined;
  }
}

export class NebulaEngine {
  private networks: Map<NetworkId, NetworkState> = new Map();
  private wallets: Map<string, StoredKeypair> = new Map();
  private activeWalletAddress: string = '';
  private lastHeartbeatMs: number = Date.now();

  constructor() {
    this.bootstrapWallets();
    this.loadOrBootstrapNetwork('mainnet');
    this.loadOrBootstrapNetwork('testnet');
    this.loadOrBootstrapNetwork('devnet');
  }

  private createDeterministicWallet(label: string, seed: string): WalletAccount {
    // Generate a real Ed25519 keypair for cryptographic transaction signing
    const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
    const pubDer = publicKey.export({ type: 'spki', format: 'der' });
    const rawPub = pubDer.subarray(-32);
    // Ed25519 address derivation: SHA256(0x00 || 32-byte pubkey)
    const addressInput = Buffer.concat([Buffer.from([0x00]), rawPub]);
    const address = '0x' + sha256Hex(addressInput);
    const privPem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();

    const account: WalletAccount = {
      address,
      label,
      publicKeyHex: '0x' + rawPub.toString('hex'),
      keyScheme: 'Ed25519',
      custody: 'node',
      createdAt: Date.now(),
    };
    this.wallets.set(address, { account, privateKeyPem: privPem });
    ledgerDb.saveWallet(account, privPem);
    void seed;
    return account;
  }

  public createWallet(label: string): WalletAccount {
    const cleanLabel = label.trim() || `Account ${this.wallets.size + 1}`;
    const acct = this.createDeterministicWallet(cleanLabel, `${cleanLabel}-${Date.now()}`);
    // On devnet and testnet, auto-airdrop 10 NEB starter gas so user can interact immediately
    this.mintFaucet('testnet', acct.address, 10);
    this.mintFaucet('devnet', acct.address, 25);
    return acct;
  }

  public registerBrowserWallet(label: string, publicKeyHex: string): WalletAccount {
    const cleanHex = publicKeyHex.replace(/^0x/, '').toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(cleanHex)) {
      throw new Error('Invalid 32-byte Ed25519 public key hex.');
    }
    const rawPub = Buffer.from(cleanHex, 'hex');
    const address = '0x' + sha256Hex(Buffer.concat([Buffer.from([0x00]), rawPub]));
    const existing = this.wallets.get(address);
    if (existing) {
      return existing.account;
    }

    const account: WalletAccount = {
      address,
      label: label.trim() || `Browser Key ${address.slice(0, 8)}`,
      publicKeyHex: '0x' + cleanHex,
      keyScheme: 'Ed25519',
      custody: 'browser',
      createdAt: Date.now(),
    };
    // Private key never leaves the user's browser; server stores public key only
    this.wallets.set(address, { account, privateKeyPem: null });
    ledgerDb.saveWallet(account, null);
    this.mintFaucet('testnet', account.address, 10);
    this.mintFaucet('devnet', account.address, 25);
    return account;
  }

  public getWallets(): { accounts: WalletAccount[]; activeAddress: string } {
    return {
      accounts: Array.from(this.wallets.values()).map((w) => w.account),
      activeAddress: '',
    };
  }

  public setActiveWallet(address: string): WalletAccount {
    const found = this.wallets.get(address);
    if (!found) {
      throw new Error('Wallet address not found in keystore.');
    }
    this.activeWalletAddress = address;
    return found.account;
  }

  private signPayload(signerAddress: string, payload: string): string {
    const kp = this.wallets.get(signerAddress);
    if (!kp || !kp.privateKeyPem) {
      return '0x' + sha256Hex(`system-sig:${signerAddress}:${payload}`);
    }
    const sig = crypto.sign(null, Buffer.from(payload), kp.privateKeyPem);
    return '0x' + sig.toString('hex');
  }

  public verifyClientEd25519Signature(params: {
    sender: string;
    publicKeyHex: string;
    signedPayload: string;
    clientSignatureHex: string;
  }): boolean {
    const cleanPub = params.publicKeyHex.replace(/^0x/, '').toLowerCase();
    const cleanSig = params.clientSignatureHex.replace(/^0x/, '').toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(cleanPub) || !/^[0-9a-f]{128}$/.test(cleanSig)) {
      return false;
    }
    const rawPub = Buffer.from(cleanPub, 'hex');
    const derivedAddress = '0x' + sha256Hex(Buffer.concat([Buffer.from([0x00]), rawPub]));
    if (derivedAddress.toLowerCase() !== params.sender.toLowerCase()) {
      return false;
    }
    // Wrap 32-byte raw Ed25519 public key into DER SPKI ASN.1 header (RFC 8410)
    const spkiPrefix = Buffer.from('302a300506032b6570032100', 'hex');
    const pubKeyObj = crypto.createPublicKey({
      key: Buffer.concat([spkiPrefix, rawPub]),
      format: 'der',
      type: 'spki',
    });
    return crypto.verify(
      null,
      Buffer.from(params.signedPayload),
      pubKeyObj,
      Buffer.from(cleanSig, 'hex')
    );
  }

  private bootstrapWallets() {
    const saved = ledgerDb.loadWallets();
    if (saved.length > 0) {
      for (const row of saved) {
        this.wallets.set(row.account.address, {
          account: {
            ...row.account,
            custody: row.privateKeyPem ? 'node' : 'browser',
          },
          privateKeyPem: row.privateKeyPem,
        });
      }
      this.activeWalletAddress = '';
      return;
    }

    const primary = this.createDeterministicWallet('Nebula Builder (Primary)', 'builder-1');
    const treasury = this.createDeterministicWallet('Protocol Treasury', 'treasury-2');
    const alice = this.createDeterministicWallet('Alice Validator Ops', 'alice-3');
    this.activeWalletAddress = '';
    void primary;
    void treasury;
    void alice;
  }

  private computeCurrentSupplyNeb(state: NetworkState): number {
    let liquidMist = 0;
    for (const obj of state.objects.values()) {
      if (obj.type === '0x2::coin::Coin<0x2::neb::NEB>') {
        liquidMist += Number(obj.fields.balance || 0);
      }
    }
    const stakedNeb = state.validators.reduce((s, v) => s + v.stakingPoolNeb, 0);
    return Number((liquidMist / MIST_PER_NEB + stakedNeb).toFixed(4));
  }

  private getValidatorKeypair(network: NetworkId, validatorAddress: string) {
    const seed = crypto
      .createHash('sha256')
      .update(`nebula-validator-ed25519:${network}:${validatorAddress}`)
      .digest();
    const pkcs8Prefix = Buffer.from('302e020100300506032b657004220420', 'hex');
    const privateKey = crypto.createPrivateKey({
      key: Buffer.concat([pkcs8Prefix, seed]),
      format: 'der',
      type: 'pkcs8',
    });
    const publicKey = crypto.createPublicKey(privateKey);
    const pubDer = publicKey.export({ type: 'spki', format: 'der' });
    const rawPub = pubDer.subarray(-32);
    return {
      privateKey,
      publicKeyHex: '0x' + rawPub.toString('hex'),
    };
  }

  private signCheckpointCertificate(state: NetworkState, cp: Checkpoint) {
    const msg = `nebula-cp:${state.network}:${cp.sequenceNumber}:${cp.epoch}:${cp.digest}`;
    const activeVals = state.validators.filter((v) => v.status === 'Active');
    const committeeSignatures: ValidatorSignature[] = [];
    let totalBps = 0;

    for (const v of activeVals) {
      const { privateKey, publicKeyHex } = this.getValidatorKeypair(state.network, v.address);
      v.publicKeyHex = publicKeyHex;
      const sig = crypto.sign(null, Buffer.from(msg), privateKey);
      committeeSignatures.push({
        validatorAddress: v.address,
        validatorName: v.name,
        publicKeyHex,
        votingPower: v.votingPower,
        signatureHex: '0x' + sig.toString('hex'),
      });
      totalBps += v.votingPower;
    }

    cp.quorumVotesBps = totalBps;
    cp.committeeSignatures = committeeSignatures;
  }

  private loadOrBootstrapNetwork(network: NetworkId) {
    const meta = ledgerDb.loadNetworkMeta(network);
    if (meta) {
      const peersMap = new Map<string, LightPeerNode>();
      for (const peer of ledgerDb.loadPeers(network)) {
        peersMap.set(peer.peerId, peer);
      }
      const state: NetworkState = {
        ...meta,
        objects: ledgerDb.loadObjects(network),
        packages: ledgerDb.loadPackages(network),
        transactions: ledgerDb.loadTransactions(network, 150),
        checkpoints: ledgerDb.loadCheckpoints(network, 60),
        validators: ledgerDb.loadValidators(network),
        peers: peersMap,
      };
      for (const v of state.validators) {
        if (!v.publicKeyHex) {
          v.publicKeyHex = this.getValidatorKeypair(network, v.address).publicKeyHex;
        }
      }
      for (const cp of state.checkpoints.slice(0, 10)) {
        if (!cp.committeeSignatures || cp.committeeSignatures.length === 0) {
          this.signCheckpointCertificate(state, cp);
        }
      }
      const liveSupply = this.computeCurrentSupplyNeb(state);
      state.totalSupplyNeb = liveSupply;
      if (!state.maxSupplyNeb || state.maxSupplyNeb < liveSupply) {
        state.maxSupplyNeb = Math.max(10_000_000_000, Math.ceil(liveSupply));
      }
      if (!state.totalMintedNeb || state.totalMintedNeb <= 0) {
        state.totalMintedNeb = liveSupply;
      }
      this.networks.set(network, state);
      this.persistNetworkMeta(state);
      return;
    }
    this.bootstrapNetwork(network);
  }

  private persistNetworkMeta(state: NetworkState) {
    ledgerDb.saveNetworkMeta({
      network: state.network,
      chainId: state.chainId,
      epoch: state.epoch,
      epochStartMs: state.epochStartMs,
      epochDurationMs: state.epochDurationMs,
      checkpointHeight: state.checkpointHeight,
      dagRound: state.dagRound,
      totalTransactions: state.totalTransactions,
      referenceGasPrice: state.referenceGasPrice,
      faucetAvailable: state.faucetAvailable,
      maxSupplyNeb: state.maxSupplyNeb,
      totalSupplyNeb: state.totalSupplyNeb,
      totalMintedNeb: state.totalMintedNeb,
      totalBurnedNeb: state.totalBurnedNeb,
    });
  }

  private persistFullNetwork(state: NetworkState) {
    ledgerDb.clearNetwork(state.network);
    this.persistNetworkMeta(state);
    ledgerDb.syncObjectsMap(state.network, state.objects);
    for (const pkg of state.packages.values()) {
      ledgerDb.savePackage(state.network, pkg);
    }
    for (const tx of state.transactions) {
      ledgerDb.saveTransaction(state.network, tx);
    }
    for (const cp of state.checkpoints) {
      ledgerDb.saveCheckpoint(state.network, cp);
    }
    ledgerDb.saveValidators(state.network, state.validators);
  }

  private bootstrapNetwork(network: NetworkId) {
    const now = Date.now();
    const isMainnet = network === 'mainnet';
    const isTestnet = network === 'testnet';

    const epoch = isMainnet ? 412 : isTestnet ? 89 : 14;
    const checkpointHeight = isMainnet ? 68_420_110 : isTestnet ? 14_820_400 : 1_240_900;
    const totalTransactions = isMainnet ? 1_942_810_400 : isTestnet ? 312_490_120 : 8_940_210;
    const referenceGasPrice = isMainnet ? 750 : isTestnet ? 1000 : 1000;

    const validatorSpecs = [
      { name: 'Nebula Foundation 01', power: 1650, stake: 18_400_000, comm: 2.0, apy: 3.42, quote: 750 },
      { name: 'Nebula Consensus Labs', power: 1520, stake: 16_950_000, comm: 3.0, apy: 3.38, quote: 750 },
      { name: 'Hyperion Staking', power: 1410, stake: 15_720_000, comm: 2.5, apy: 3.41, quote: 750 },
      { name: 'Aether Consensus', power: 1380, stake: 15_390_000, comm: 4.0, apy: 3.31, quote: 800 },
      { name: 'Vortex Cloud Nodes', power: 1290, stake: 14_380_000, comm: 5.0, apy: 3.24, quote: 750 },
      { name: 'Polaris Move Labs', power: 1120, stake: 12_490_000, comm: 2.0, apy: 3.45, quote: 700 },
      { name: 'Solstice Infrastructure', power: 940, stake: 10_480_000, comm: 3.5, apy: 3.35, quote: 750 },
      { name: 'Meridian Custody', power: 690, stake: 7_690_000, comm: 4.5, apy: 3.29, quote: 850 },
    ];

    const validators: ValidatorInfo[] = validatorSpecs.map((v, idx) => {
      const address = makeHexId(`validator:${network}:${v.name}:${idx}`);
      return {
        address,
        name: v.name,
        description: `Institutional Nebula DAG validator operating on Nebula ${network}.`,
        publicKeyHex: this.getValidatorKeypair(network, address).publicKeyHex,
        votingPower: v.power,
        stakingPoolNeb: isMainnet ? v.stake : Math.round(v.stake * (isTestnet ? 0.45 : 0.15)),
        commissionRate: v.comm,
        apy: v.apy,
        gasPriceQuote: isMainnet ? v.quote : referenceGasPrice,
        nextEpochStake: isMainnet
          ? Math.round(v.stake * 1.008)
          : Math.round(v.stake * (isTestnet ? 0.46 : 0.16)),
        dagRoundsCommitted: (isMainnet ? 482000 : isTestnet ? 140200 : 28400) + idx * 17,
        status: 'Active',
      };
    });

    const state: NetworkState = {
      network,
      chainId: sha256Hex(`nebula-genesis-${network}`).slice(0, 8),
      epoch,
      epochStartMs: now - 1000 * 60 * 60 * 11,
      epochDurationMs: 1000 * 60 * 60 * 24,
      checkpointHeight,
      dagRound: isMainnet ? 912_400 : isTestnet ? 245_100 : 41_200,
      totalTransactions,
      referenceGasPrice,
      faucetAvailable: network !== 'mainnet',
      maxSupplyNeb: 10_000_000_000,
      totalSupplyNeb: 0,
      totalMintedNeb: 0,
      totalBurnedNeb: 0,
      objects: new Map(),
      packages: new Map(),
      transactions: [],
      checkpoints: [],
      validators,
      peers: new Map(),
    };

    this.networks.set(network, state);

    // Seed System Packages 0x1 (MoveStdlib) and 0x2 (NebulaFramework)
    this.seedSystemPackages(state, now);

    // Seed initial wallet coins & objects across networks
    const walletList = Array.from(this.wallets.values()).map((w) => w.account);
    const builder = walletList[0];
    const treasury = walletList[1];
    const alice = walletList[2];

    const genesisDigest = makeDigest(`genesis-${network}`);
    const genesisObjects: string[] = [];

    // Create 0x6 Clock shared object & 0x5 NebulaSystemState shared object
    const clockId = padSystemId('6');
    state.objects.set(clockId, {
      objectId: clockId,
      version: 1,
      digest: makeDigest(`clock-${network}`),
      type: '0x2::clock::Clock',
      owner: { kind: 'Shared', initialSharedVersion: 1 },
      storageRebate: 0,
      previousTransaction: genesisDigest,
      fields: { timestamp_ms: now },
      createdAt: now - 86_400_000,
      updatedAt: now,
    });
    genesisObjects.push(clockId);

    const sysStateId = padSystemId('5');
    state.objects.set(sysStateId, {
      objectId: sysStateId,
      version: epoch,
      digest: makeDigest(`sys-${network}`),
      type: '0x2::nebula_system::NebulaSystemState',
      owner: { kind: 'Shared', initialSharedVersion: 1 },
      storageRebate: 0,
      previousTransaction: genesisDigest,
      fields: {
        epoch,
        protocol_version: 64,
        reference_gas_price: referenceGasPrice,
        safe_mode: false,
      },
      createdAt: now - 86_400_000,
      updatedAt: now,
    });
    genesisObjects.push(sysStateId);

    // Give accounts realistic balances per network
    const builderNeb = isMainnet ? 142.5 : isTestnet ? 25 : 100;
    const treasuryNeb = isMainnet ? 450_000 : isTestnet ? 12_500 : 50_000;
    const aliceNeb = isMainnet ? 2_850 : isTestnet ? 480 : 1_200;

    const coin1 = this.createCoinObject(state, builder.address, builderNeb * MIST_PER_NEB, genesisDigest, now - 360_000);
    const coin2 = this.createCoinObject(state, builder.address, (isMainnet ? 18.25 : 5) * MIST_PER_NEB, genesisDigest, now - 240_000);
    const coinT = this.createCoinObject(state, treasury.address, treasuryNeb * MIST_PER_NEB, genesisDigest, now - 500_000);
    const coinA = this.createCoinObject(state, alice.address, aliceNeb * MIST_PER_NEB, genesisDigest, now - 420_000);
    genesisObjects.push(coin1.objectId, coin2.objectId, coinT.objectId, coinA.objectId);

    // Record Genesis Transaction
    const genesisTx: NebulaTransaction = {
      digest: genesisDigest,
      network,
      sender: padSystemId('0'),
      checkpoint: checkpointHeight - 6,
      epoch,
      timestamp: now - 3_600_000,
      executionPath: 'Consensus',
      dagRound: state.dagRound - 20,
      status: 'success',
      kind: 'Genesis',
      commands: [],
      inputObjectIds: [],
      createdObjectIds: genesisObjects,
      mutatedObjectIds: [],
      deletedObjectIds: [],
      events: [],
      gas: {
        computationCost: 0,
        storageCost: 0,
        storageRebate: 0,
        nonRefundableStorageFee: 0,
        netGasUsed: 0,
        gasPrice: referenceGasPrice,
        gasBudget: 0,
      },
      signature: '0x00',
    };
    state.transactions.push(genesisTx);

    // Pre-deploy Move contracts (Hero Forge + AMM Pool) and execute realistic sample transactions
    const heroTemplate = MOVE_TEMPLATES[0];
    const ammTemplate = MOVE_TEMPLATES[2];

    const heroDeploy = this.executePtbInternal(
      state,
      builder.address,
      [{ kind: 'Publish', sourceCode: heroTemplate.sourceCode }],
      now - 180_000,
      true
    );
    const heroPkgId = heroDeploy.createdPackages[0];

    if (heroPkgId) {
      this.executePtbInternal(
        state,
        builder.address,
        [
          {
            kind: 'MoveCall',
            packageId: heroPkgId,
            module: 'hero',
            function: 'init_forge',
            typeArgs: [],
            args: [1000000],
          },
        ],
        now - 120_000,
        true
      );
      const forgeObj = Array.from(state.objects.values()).find((o) =>
        o.type.includes('::hero::ForgeRegistry')
      );
      if (forgeObj) {
        this.executePtbInternal(
          state,
          builder.address,
          [
            {
              kind: 'MoveCall',
              packageId: heroPkgId,
              module: 'hero',
              function: 'mint_hero',
              typeArgs: [],
              args: [forgeObj.objectId, 'Valkyrie Prime', 'Chronomancer'],
            },
          ],
          now - 65_000,
          true
        );
      }
    }

    const ammDeploy = this.executePtbInternal(
      state,
      alice.address,
      [{ kind: 'Publish', sourceCode: ammTemplate.sourceCode }],
      now - 95_000,
      true
    );
    const ammPkgId = ammDeploy.createdPackages[0];
    if (ammPkgId) {
      this.executePtbInternal(
        state,
        alice.address,
        [
          {
            kind: 'MoveCall',
            packageId: ammPkgId,
            module: 'amm_pool',
            function: 'create_pool',
            typeArgs: [],
            args: ['NEB/USDC', 500000, 1250000],
          },
        ],
        now - 45_000,
        true
      );
      const poolObj = Array.from(state.objects.values()).find((o) =>
        o.type.includes('::amm_pool::LiquidityPool')
      );
      if (poolObj) {
        this.executePtbInternal(
          state,
          builder.address,
          [
            {
              kind: 'MoveCall',
              packageId: ammPkgId,
              module: 'amm_pool',
              function: 'swap_a_for_b',
              typeArgs: [],
              args: [poolObj.objectId, 2500],
            },
          ],
          now - 18_000,
          true
        );
      }
    }

    // Seed a recent P2P NEB transfer
    this.executePtbInternal(
      state,
      alice.address,
      [
        {
          kind: 'MoveCall',
          packageId: padSystemId('2'),
          module: 'neb',
          function: 'transfer_neb',
          typeArgs: [],
          args: [builder.address, 4.5],
        },
      ],
      now - 9_000,
      true
    );

    // Compute live genesis circulating supply & initialize supply counters
    const genesisSupply = this.computeCurrentSupplyNeb(state);
    state.totalSupplyNeb = genesisSupply;
    state.totalMintedNeb = Number((genesisSupply + state.totalBurnedNeb).toFixed(4));

    // Ensure checkpoints exist and persist initial genesis snapshot
    this.buildInitialCheckpoints(state);
    this.persistFullNetwork(state);
  }

  private seedSystemPackages(state: NetworkState, now: number) {
    const pkg0x1: MovePackage = {
      packageId: padSystemId('1'),
      version: 1,
      publisher: padSystemId('0'),
      publishedAt: now - 86_400_000,
      txDigest: makeDigest(`sys-0x1-${state.network}`),
      modules: [
        {
          name: 'string',
          structs: [{ name: 'String', abilities: ['copy', 'drop', 'store'], fields: [{ name: 'bytes', type: 'vector<u8>' }] }],
          functions: [
            { name: 'utf8', visibility: 'public', typeParams: [], params: [{ name: 'bytes', type: 'vector<u8>' }], returnType: 'String' },
          ],
        },
        {
          name: 'option',
          structs: [{ name: 'Option', abilities: ['copy', 'drop', 'store'], fields: [{ name: 'vec', type: 'vector<Element>' }] }],
          functions: [],
        },
      ],
      sourceCode: `module std::string {\n    struct String has copy, drop, store { bytes: vector<u8> }\n    public fun utf8(bytes: vector<u8>): String { String { bytes } }\n}`,
      bytecodeHex: '0xa11ceb0b06000001systemstdlib',
    };

    const pkg0x2: MovePackage = {
      packageId: padSystemId('2'),
      version: 1,
      publisher: padSystemId('0'),
      publishedAt: now - 86_400_000,
      txDigest: makeDigest(`sys-0x2-${state.network}`),
      modules: [
        {
          name: 'neb',
          structs: [
            { name: 'NEB', abilities: ['drop'], fields: [] },
          ],
          functions: [
            {
              name: 'transfer_neb',
              visibility: 'public entry',
              typeParams: [],
              params: [
                { name: 'recipient', type: 'address' },
                { name: 'amount_neb', type: 'u64' },
                { name: 'ctx', type: '&mut TxContext', isTxContext: true },
              ],
            },
          ],
        },
        {
          name: 'coin',
          structs: [
            {
              name: 'Coin',
              abilities: ['key', 'store'],
              fields: [
                { name: 'id', type: 'UID' },
                { name: 'balance', type: 'u64' },
              ],
            },
          ],
          functions: [
            {
              name: 'split',
              visibility: 'public entry',
              typeParams: ['T'],
              params: [
                { name: 'self', type: '&mut Coin<T>' },
                { name: 'split_amount', type: 'u64' },
                { name: 'ctx', type: '&mut TxContext', isTxContext: true },
              ],
            },
          ],
        },
      ],
      sourceCode: `module nebula::neb {\n    use nebula::coin::Coin;\n    use nebula::transfer;\n    use nebula::tx_context::TxContext;\n    struct NEB has drop {}\n    public entry fun transfer_neb(recipient: address, amount_neb: u64, ctx: &mut TxContext) {\n        // Native gas-backed NEB coin split & transfer\n    }\n}`,
      bytecodeHex: '0xa11ceb0b06000002nebulaframework',
    };

    state.packages.set(pkg0x1.packageId, pkg0x1);
    state.packages.set(pkg0x2.packageId, pkg0x2);

    // Also store immutable package objects in state.objects for explorer inspection
    for (const pkg of [pkg0x1, pkg0x2]) {
      state.objects.set(pkg.packageId, {
        objectId: pkg.packageId,
        version: 1,
        digest: makeDigest(`pkg-${pkg.packageId}-${state.network}`),
        type: 'package',
        owner: { kind: 'Immutable' },
        storageRebate: 0,
        previousTransaction: pkg.txDigest,
        fields: {
          packageId: pkg.packageId,
          modules: pkg.modules.map((m) => m.name),
          publisher: pkg.publisher,
        },
        createdAt: pkg.publishedAt,
        updatedAt: pkg.publishedAt,
      });
    }
  }

  private createCoinObject(
    state: NetworkState,
    ownerAddress: string,
    balanceMist: number,
    txDigest: string,
    timestamp: number
  ): NebulaObject {
    const objectId = makeHexId();
    const obj: NebulaObject = {
      objectId,
      version: 1,
      digest: makeDigest(`${objectId}:${balanceMist}:${timestamp}`),
      type: '0x2::coin::Coin<0x2::neb::NEB>',
      owner: { kind: 'AddressOwner', address: ownerAddress },
      storageRebate: 988_000,
      previousTransaction: txDigest,
      fields: {
        balance: Math.round(balanceMist),
        symbol: 'NEB',
        decimals: 9,
      },
      createdAt: timestamp,
      updatedAt: timestamp,
    };
    state.objects.set(objectId, obj);
    return obj;
  }

  private buildInitialCheckpoints(state: NetworkState) {
    // Group transactions chronologically into checkpoints
    const sortedTxs = [...state.transactions].sort((a, b) => b.checkpoint - a.checkpoint);
    const seen = new Set<number>();
    let prevDigest = makeDigest(`prev-cp-${state.network}`);

    for (const tx of sortedTxs.reverse()) {
      if (seen.has(tx.checkpoint)) continue;
      seen.add(tx.checkpoint);
      const cpTxs = state.transactions.filter((t) => t.checkpoint === tx.checkpoint);
      const cpDigest = makeDigest(`cp-${state.network}-${tx.checkpoint}`);
      const cp: Checkpoint = {
        sequenceNumber: tx.checkpoint,
        digest: cpDigest,
        epoch: tx.epoch,
        timestamp: tx.timestamp,
        networkTotalTransactions: state.totalTransactions - (state.checkpointHeight - tx.checkpoint) * 2,
        previousDigest: prevDigest,
        transactions: cpTxs.map((t) => t.digest),
        gasSummary: {
          computationCost: cpTxs.reduce((s, t) => s + t.gas.computationCost, 0),
          storageCost: cpTxs.reduce((s, t) => s + t.gas.storageCost, 0),
          storageRebate: cpTxs.reduce((s, t) => s + t.gas.storageRebate, 0),
        },
      };
      this.signCheckpointCertificate(state, cp);
      state.checkpoints.unshift(cp);
      prevDigest = cpDigest;
    }
  }

  public ensureFreshHeartbeat() {
    if (Date.now() - this.lastHeartbeatMs >= 4500) {
      this.advanceHeartbeat();
    }
  }

  public advanceHeartbeat() {
    const now = Date.now();
    this.lastHeartbeatMs = now;
    for (const state of this.networks.values()) {
      state.dagRound += 1;
      state.checkpointHeight += 1;
      const baseTps = state.network === 'mainnet' ? 4820 : state.network === 'testnet' ? 1420 : 380;
      const txDelta = Math.max(1, Math.floor(baseTps / 40) + Math.floor(Math.random() * 6));
      state.totalTransactions += txDelta;

      // Update Clock object
      const clock = state.objects.get(padSystemId('6'));
      if (clock) {
        clock.fields.timestamp_ms = now;
        clock.updatedAt = now;
      }

      // Advance validator DAG round counts
      state.validators.forEach((v, i) => {
        if (i % 2 === state.dagRound % 2) {
          v.dagRoundsCommitted += 1;
        }
      });

      const prevCp = state.checkpoints[0];
      const cp: Checkpoint = {
        sequenceNumber: state.checkpointHeight,
        digest: makeDigest(`cp-${state.network}-${state.checkpointHeight}-${now}`),
        epoch: state.epoch,
        timestamp: now,
        networkTotalTransactions: state.totalTransactions,
        previousDigest: prevCp ? prevCp.digest : makeDigest('genesis'),
        transactions: [],
        gasSummary: {
          computationCost: txDelta * 450_000,
          storageCost: txDelta * 120_000,
          storageRebate: txDelta * 90_000,
        },
      };
      this.signCheckpointCertificate(state, cp);
      state.checkpoints.unshift(cp);
      if (state.checkpoints.length > 60) {
        state.checkpoints.length = 60;
      }
      this.persistNetworkMeta(state);
      ledgerDb.saveCheckpoint(state.network, cp);
      if (clock) ledgerDb.upsertObject(state.network, clock);
      ledgerDb.saveValidators(state.network, state.validators);
    }
  }

  private getNetworkState(network: NetworkId): NetworkState {
    const state = this.networks.get(network);
    if (!state) {
      throw new Error(`Unknown network: ${network}`);
    }
    return state;
  }

  public getMetrics(network: NetworkId): NetworkMetrics {
    const state = this.getNetworkState(network);
    const now = Date.now();
    const elapsed = (now - state.epochStartMs) % state.epochDurationMs;
    const epochProgressPct = Math.min(99.9, Math.max(1.2, (elapsed / state.epochDurationMs) * 100));
    const totalStakedNeb = state.validators.reduce((s, v) => s + v.stakingPoolNeb, 0);
    const baseTps = network === 'mainnet' ? 4680 : network === 'testnet' ? 1380 : 340;
    const tps = baseTps + (state.dagRound % 95);
    const currentSupplyNeb = this.computeCurrentSupplyNeb(state);
    state.totalSupplyNeb = currentSupplyNeb;

    return {
      network: state.network,
      chainId: state.chainId,
      epoch: state.epoch,
      epochProgressPct: Number(epochProgressPct.toFixed(1)),
      checkpointHeight: state.checkpointHeight,
      totalTransactions: state.totalTransactions,
      totalObjects: state.objects.size,
      totalPackages: state.packages.size,
      activeValidators: state.validators.filter((v) => v.status === 'Active').length,
      referenceGasPrice: state.referenceGasPrice,
      tps,
      maxSupplyNeb: state.maxSupplyNeb,
      currentSupplyNeb,
      totalMintedNeb: Number(state.totalMintedNeb.toFixed(4)),
      totalBurnedNeb: Number(state.totalBurnedNeb.toFixed(4)),
      totalSupplyNeb: currentSupplyNeb,
      totalStakedNeb,
      faucetAvailable: state.faucetAvailable,
    };
  }

  public getValidators(network: NetworkId): ValidatorInfo[] {
    return this.getNetworkState(network).validators;
  }

  public getCheckpoints(network: NetworkId, limit = 25): Checkpoint[] {
    return this.getNetworkState(network).checkpoints.slice(0, limit);
  }

  public getTransactions(network: NetworkId, limit = 40): NebulaTransaction[] {
    return [...this.getNetworkState(network).transactions]
      .sort((a, b) => b.timestamp - a.timestamp)
      .slice(0, limit);
  }

  public getObjects(network: NetworkId, filter?: { owner?: string; type?: string }): NebulaObject[] {
    let items = Array.from(this.getNetworkState(network).objects.values());
    if (filter?.owner) {
      items = items.filter(
        (o) => o.owner.kind === 'AddressOwner' && o.owner.address.toLowerCase() === filter.owner!.toLowerCase()
      );
    }
    if (filter?.type) {
      const q = filter.type.toLowerCase();
      items = items.filter((o) => o.type.toLowerCase().includes(q));
    }
    return items.sort((a, b) => b.updatedAt - a.updatedAt);
  }

  public getPackages(network: NetworkId): MovePackage[] {
    return Array.from(this.getNetworkState(network).packages.values()).sort(
      (a, b) => b.publishedAt - a.publishedAt
    );
  }

  public getAddressSummary(network: NetworkId, address: string) {
    const state = this.getNetworkState(network);
    const ownedObjects = Array.from(state.objects.values()).filter(
      (o) => o.owner.kind === 'AddressOwner' && o.owner.address.toLowerCase() === address.toLowerCase()
    );
    const coinObjects = ownedObjects.filter((o) => o.type === '0x2::coin::Coin<0x2::neb::NEB>');
    const totalBalanceMist = coinObjects.reduce(
      (sum, c) => sum + Number(c.fields.balance || 0),
      0
    );
    const txs = state.transactions
      .filter(
        (tx) =>
          tx.sender.toLowerCase() === address.toLowerCase() ||
          tx.events.some((e) => JSON.stringify(e.parsedJson).toLowerCase().includes(address.toLowerCase()))
      )
      .sort((a, b) => b.timestamp - a.timestamp);

    return {
      address,
      totalBalanceMist,
      totalBalanceNeb: totalBalanceMist / MIST_PER_NEB,
      coinCount: coinObjects.length,
      ownedObjects,
      transactions: txs,
    };
  }

  public search(network: NetworkId, rawQuery: string): SearchResult[] {
    const q = rawQuery.trim();
    if (!q) return [];
    const ql = q.toLowerCase();
    const state = this.getNetworkState(network);
    const results: SearchResult[] = [];

    // Checkports by sequence number
    if (/^\d+$/.test(q)) {
      const seq = Number(q);
      const cp = state.checkpoints.find((c) => c.sequenceNumber === seq);
      if (cp) {
        results.push({
          kind: 'checkpoint',
          id: String(cp.sequenceNumber),
          title: `Checkpoint #${cp.sequenceNumber.toLocaleString()}`,
          subtitle: `Epoch ${cp.epoch} · ${cp.transactions.length} transactions`,
        });
      }
    }

    // Transactions by digest
    for (const tx of state.transactions) {
      if (tx.digest.toLowerCase().includes(ql)) {
        results.push({
          kind: 'transaction',
          id: tx.digest,
          title: tx.digest,
          subtitle: `${tx.kind} · ${tx.executionPath} · ${tx.status}`,
        });
      }
    }

    // Packages by packageId or module name
    for (const pkg of state.packages.values()) {
      const modNames = pkg.modules.map((m) => m.name).join(', ');
      if (pkg.packageId.toLowerCase().includes(ql) || modNames.toLowerCase().includes(ql)) {
        results.push({
          kind: 'package',
          id: pkg.packageId,
          title: `Package ${pkg.packageId.slice(0, 12)}...`,
          subtitle: `Modules: ${modNames}`,
        });
      }
    }

    // Objects by objectId or type
    for (const obj of state.objects.values()) {
      if (obj.type === 'package') continue;
      if (obj.objectId.toLowerCase().includes(ql) || obj.type.toLowerCase().includes(ql)) {
        results.push({
          kind: 'object',
          id: obj.objectId,
          title: obj.objectId,
          subtitle: `${obj.type} · v${obj.version}`,
        });
      }
    }

    // Known wallet or validator addresses or 0x... 64 hex
    for (const { account } of this.wallets.values()) {
      if (account.address.toLowerCase().includes(ql) || account.label.toLowerCase().includes(ql)) {
        results.push({
          kind: 'address',
          id: account.address,
          title: account.label,
          subtitle: account.address,
        });
      }
    }

    if (q.startsWith('0x') && q.length >= 10 && !results.some((r) => r.id.toLowerCase() === ql)) {
      results.push({
        kind: 'address',
        id: q,
        title: `Address ${q.slice(0, 14)}...`,
        subtitle: 'Inspect address balance & owned objects',
      });
    }

    return results.slice(0, 12);
  }

  public getEntityDetail(network: NetworkId, kind: string, id: string) {
    const state = this.getNetworkState(network);
    if (kind === 'transaction') {
      return state.transactions.find((t) => t.digest === id) || null;
    }
    if (kind === 'object') {
      return state.objects.get(id) || null;
    }
    if (kind === 'package') {
      return state.packages.get(id) || null;
    }
    if (kind === 'checkpoint') {
      return state.checkpoints.find((c) => String(c.sequenceNumber) === id) || null;
    }
    if (kind === 'address') {
      return this.getAddressSummary(network, id);
    }
    return null;
  }

  public mintFaucet(network: NetworkId, recipientAddress: string, amountNeb = 10): NebulaTransaction {
    const state = this.getNetworkState(network);
    if (!state.faucetAvailable) {
      throw new Error('Faucet is disabled on Mainnet. Switch to Testnet or Devnet to mint test NEB.');
    }
    if (!recipientAddress || !recipientAddress.startsWith('0x')) {
      throw new Error('Invalid Nebula recipient address.');
    }
    if (!Number.isFinite(amountNeb) || amountNeb <= 0) {
      throw new Error('Faucet mint amount must be greater than 0 NEB.');
    }

    const currentSupply = this.computeCurrentSupplyNeb(state);
    if (currentSupply + amountNeb > state.maxSupplyNeb) {
      throw new Error(
        `Mint rejected: exceeds max supply cap (${state.maxSupplyNeb.toLocaleString()} NEB).`
      );
    }

    const now = Date.now();
    const txDigest = makeDigest(`faucet:${network}:${recipientAddress}:${now}:${Math.random()}`);
    const amountMist = Math.round(amountNeb * MIST_PER_NEB);
    const coin = this.createCoinObject(state, recipientAddress, amountMist, txDigest, now);

    state.checkpointHeight += 1;
    state.totalTransactions += 1;
    state.totalMintedNeb = Number((state.totalMintedNeb + amountNeb).toFixed(4));
    state.totalSupplyNeb = this.computeCurrentSupplyNeb(state);

    const tx: NebulaTransaction = {
      digest: txDigest,
      network,
      sender: padSystemId('faucet'),
      checkpoint: state.checkpointHeight,
      epoch: state.epoch,
      timestamp: now,
      executionPath: 'FastPath',
      status: 'success',
      kind: 'FaucetMint',
      commands: [
        {
          kind: 'TransferObjects',
          objectIds: [coin.objectId],
          recipient: recipientAddress,
        },
      ],
      inputObjectIds: [],
      createdObjectIds: [coin.objectId],
      mutatedObjectIds: [],
      deletedObjectIds: [],
      events: [
        {
          id: `${txDigest}:0`,
          packageId: padSystemId('2'),
          module: 'faucet',
          type: '0x2::faucet::CoinsDispensed',
          sender: padSystemId('faucet'),
          parsedJson: {
            recipient: recipientAddress,
            amount_mist: amountMist,
            amount_neb: amountNeb,
            coin_object_id: coin.objectId,
          },
        },
      ],
      gas: {
        computationCost: 240_000,
        storageCost: 988_000,
        storageRebate: 0,
        nonRefundableStorageFee: 9_880,
        netGasUsed: 1_228_000,
        gasPrice: state.referenceGasPrice,
        gasBudget: 5_000_000,
      },
      signature: this.signPayload(padSystemId('faucet'), txDigest),
    };

    state.transactions.unshift(tx);
    this.recordTxCheckpoint(state, tx);
    ledgerDb.upsertObject(state.network, coin);
    ledgerDb.saveTransaction(state.network, tx);
    this.persistNetworkMeta(state);
    return tx;
  }

  public executePtb(
    network: NetworkId,
    sender: string,
    commands: PtbCommand[],
    gasBudget = 50_000_000,
    clientAuth?: {
      clientSignatureHex?: string;
      publicKeyHex?: string;
      signedPayload?: string;
    }
  ): NebulaTransaction {
    const state = this.getNetworkState(network);

    if (!clientAuth?.clientSignatureHex || !clientAuth?.publicKeyHex || !clientAuth?.signedPayload) {
      throw new Error('Ed25519 client signature is required to authorize this transaction.');
    }

    const ok = this.verifyClientEd25519Signature({
      sender,
      publicKeyHex: clientAuth.publicKeyHex,
      signedPayload: clientAuth.signedPayload,
      clientSignatureHex: clientAuth.clientSignatureHex,
    });
    if (!ok) {
      throw new Error('Invalid Ed25519 signature for transaction sender.');
    }
    const expectedCmdHash = sha256Hex(JSON.stringify(commands));
    if (!clientAuth.signedPayload.includes(expectedCmdHash)) {
      throw new Error('Signed payload command digest mismatch.');
    }
    const verifiedClientSig = '0x' + clientAuth.clientSignatureHex.replace(/^0x/, '');

    const res = this.executePtbInternal(
      state,
      sender,
      commands,
      Date.now(),
      false,
      gasBudget,
      verifiedClientSig
    );
    return res.tx;
  }

  private recordTxCheckpoint(state: NetworkState, tx: NebulaTransaction) {
    const prevCp = state.checkpoints[0];
    const cp: Checkpoint = {
      sequenceNumber: tx.checkpoint,
      digest: makeDigest(`cp-${state.network}-${tx.checkpoint}-${tx.digest}`),
      epoch: tx.epoch,
      timestamp: tx.timestamp,
      networkTotalTransactions: state.totalTransactions,
      previousDigest: prevCp ? prevCp.digest : makeDigest('genesis'),
      transactions: [tx.digest],
      gasSummary: {
        computationCost: tx.gas.computationCost,
        storageCost: tx.gas.storageCost,
        storageRebate: tx.gas.storageRebate,
      },
    };
    this.signCheckpointCertificate(state, cp);
    state.checkpoints.unshift(cp);
    if (state.checkpoints.length > 60) {
      state.checkpoints.length = 60;
    }
    ledgerDb.saveCheckpoint(state.network, cp);
  }

  private executePtbInternal(
    state: NetworkState,
    sender: string,
    commands: PtbCommand[],
    timestamp: number,
    skipCheckpointAppend: boolean,
    gasBudget = 50_000_000,
    explicitSignature?: string
  ): { tx: NebulaTransaction; createdPackages: string[] } {
    if (!commands || commands.length === 0) {
      throw new Error('Programmable Transaction Block must contain at least one command.');
    }

    // Pick gas coin owned by sender
    const senderCoins = Array.from(state.objects.values())
      .filter(
        (o) =>
          o.type === '0x2::coin::Coin<0x2::neb::NEB>' &&
          o.owner.kind === 'AddressOwner' &&
          o.owner.address.toLowerCase() === sender.toLowerCase()
      )
      .sort((a, b) => Number(b.fields.balance || 0) - Number(a.fields.balance || 0));

    const gasCoin = senderCoins[0];
    if (!gasCoin || Number(gasCoin.fields.balance || 0) < 2_000_000) {
      throw new Error(
        `Insufficient NEB gas balance for sender ${sender.slice(0, 10)}... Request test NEB from the Faucet.`
      );
    }

    const txDigest = makeDigest(`ptb:${state.network}:${sender}:${timestamp}:${Math.random()}`);

    // Snapshot objects for atomic rollback on failure
    const snapshot = new Map<string, NebulaObject>();
    for (const [k, v] of state.objects.entries()) {
      snapshot.set(k, structuredClone(v));
    }
    const pkgSnapshot = new Map<string, MovePackage>(state.packages);

    const inputObjectIds = new Set<string>([gasCoin.objectId]);
    const createdObjectIds: string[] = [];
    const mutatedObjectIds = new Set<string>([gasCoin.objectId]);
    const deletedObjectIds: string[] = [];
    const events: NebulaEvent[] = [];
    const createdPackages: string[] = [];
    let touchesSharedObject = false;

    let computationCost = 450_000 + commands.length * 320_000;
    let storageCost = 0;
    let storageRebate = 0;
    let status: 'success' | 'failure' = 'success';
    let errorMessage: string | undefined;

    try {
      for (let cmdIdx = 0; cmdIdx < commands.length; cmdIdx++) {
        const cmd = commands[cmdIdx];

        if (cmd.kind === 'SplitCoins') {
          const source = state.objects.get(cmd.coinObjectId);
          if (!source || source.type !== '0x2::coin::Coin<0x2::neb::NEB>') {
            throw new Error(`SplitCoins: Coin object ${cmd.coinObjectId} not found.`);
          }
          if (source.owner.kind !== 'AddressOwner' || source.owner.address.toLowerCase() !== sender.toLowerCase()) {
            throw new Error(`SplitCoins: Sender does not own coin ${cmd.coinObjectId}.`);
          }
          inputObjectIds.add(source.objectId);
          const totalSplit = cmd.amounts.reduce((s, a) => s + Math.round(a), 0);
          if (totalSplit <= 0) {
            throw new Error('SplitCoins: Split amounts must be positive MIST values.');
          }
          const currentBal = Number(source.fields.balance || 0);
          if (currentBal < totalSplit) {
            throw new Error(`SplitCoins: Insufficient coin balance (${currentBal} MIST < ${totalSplit} MIST).`);
          }
          source.fields.balance = currentBal - totalSplit;
          source.version += 1;
          source.previousTransaction = txDigest;
          source.updatedAt = timestamp;
          source.digest = makeDigest(`${source.objectId}:${source.version}:${timestamp}`);
          mutatedObjectIds.add(source.objectId);

          for (const amt of cmd.amounts) {
            const newCoin = this.createCoinObject(state, sender, Math.round(amt), txDigest, timestamp);
            createdObjectIds.push(newCoin.objectId);
            storageCost += 988_000;
          }
          computationCost += 210_000;
        } else if (cmd.kind === 'MergeCoins') {
          const dest = state.objects.get(cmd.destinationCoinId);
          if (!dest || dest.type !== '0x2::coin::Coin<0x2::neb::NEB>') {
            throw new Error(`MergeCoins: Destination coin ${cmd.destinationCoinId} not found.`);
          }
          if (dest.owner.kind !== 'AddressOwner' || dest.owner.address.toLowerCase() !== sender.toLowerCase()) {
            throw new Error(`MergeCoins: Sender does not own destination coin.`);
          }
          inputObjectIds.add(dest.objectId);
          let added = 0;
          for (const srcId of cmd.sourceCoinIds) {
            if (srcId === dest.objectId) continue;
            const src = state.objects.get(srcId);
            if (!src || src.type !== '0x2::coin::Coin<0x2::neb::NEB>') {
              throw new Error(`MergeCoins: Source coin ${srcId} not found.`);
            }
            if (src.owner.kind !== 'AddressOwner' || src.owner.address.toLowerCase() !== sender.toLowerCase()) {
              throw new Error(`MergeCoins: Sender does not own source coin ${srcId}.`);
            }
            inputObjectIds.add(src.objectId);
            added += Number(src.fields.balance || 0);
            storageRebate += src.storageRebate;
            state.objects.delete(srcId);
            deletedObjectIds.push(srcId);
          }
          dest.fields.balance = Number(dest.fields.balance || 0) + added;
          dest.version += 1;
          dest.previousTransaction = txDigest;
          dest.updatedAt = timestamp;
          dest.digest = makeDigest(`${dest.objectId}:${dest.version}:${timestamp}`);
          mutatedObjectIds.add(dest.objectId);
          computationCost += 180_000;
        } else if (cmd.kind === 'TransferObjects') {
          if (!cmd.recipient || !cmd.recipient.startsWith('0x')) {
            throw new Error('TransferObjects: Invalid recipient address.');
          }
          for (const objId of cmd.objectIds) {
            const obj = state.objects.get(objId);
            if (!obj) {
              throw new Error(`TransferObjects: Object ${objId} not found.`);
            }
            if (obj.owner.kind !== 'AddressOwner' || obj.owner.address.toLowerCase() !== sender.toLowerCase()) {
              throw new Error(`TransferObjects: Sender does not own object ${objId}.`);
            }
            inputObjectIds.add(objId);
            obj.owner = { kind: 'AddressOwner', address: cmd.recipient };
            obj.version += 1;
            obj.previousTransaction = txDigest;
            obj.updatedAt = timestamp;
            obj.digest = makeDigest(`${obj.objectId}:${obj.version}:${cmd.recipient}:${timestamp}`);
            mutatedObjectIds.add(objId);
          }
          computationCost += 240_000;
        } else if (cmd.kind === 'Publish') {
          const compiled = compileMoveSource(cmd.sourceCode);
          if (!compiled.success) {
            throw new Error(`Move Compilation Failed: ${compiled.errors[0]?.message || 'Syntax error'}`);
          }
          const packageId = makeHexId(`pkg:${sender}:${timestamp}:${Math.random()}`);
          const upgradeCapId = makeHexId(`upgradecap:${packageId}`);

          const newPkg: MovePackage = {
            packageId,
            version: 1,
            publisher: sender,
            publishedAt: timestamp,
            txDigest,
            upgradeCapId,
            modules: compiled.modules,
            sourceCode: cmd.sourceCode,
            bytecodeHex: compiled.bytecodeHex,
          };
          state.packages.set(packageId, newPkg);
          createdPackages.push(packageId);

          // Immutable package object
          state.objects.set(packageId, {
            objectId: packageId,
            version: 1,
            digest: makeDigest(`pkgobj:${packageId}`),
            type: 'package',
            owner: { kind: 'Immutable' },
            storageRebate: 0,
            previousTransaction: txDigest,
            fields: {
              packageId,
              modules: compiled.modules.map((m) => m.name),
              publisher: sender,
            },
            createdAt: timestamp,
            updatedAt: timestamp,
          });
          createdObjectIds.push(packageId);

          // Owned UpgradeCap object
          state.objects.set(upgradeCapId, {
            objectId: upgradeCapId,
            version: 1,
            digest: makeDigest(`cap:${upgradeCapId}`),
            type: '0x2::package::UpgradeCap',
            owner: { kind: 'AddressOwner', address: sender },
            storageRebate: 1_240_000,
            previousTransaction: txDigest,
            fields: {
              package: packageId,
              version: 1,
              policy: 0,
            },
            createdAt: timestamp,
            updatedAt: timestamp,
          });
          createdObjectIds.push(upgradeCapId);

          events.push({
            id: `${txDigest}:${events.length}`,
            packageId: padSystemId('2'),
            module: 'package',
            type: '0x2::package::PackagePublished',
            sender,
            parsedJson: {
              package_id: packageId,
              upgrade_cap_id: upgradeCapId,
              modules: compiled.modules.map((m) => m.name),
            },
          });

          computationCost += compiled.estimatedGas;
          storageCost += 2_450_000;
        } else if (cmd.kind === 'MoveCall') {
          const pkg = state.packages.get(cmd.packageId);
          if (!pkg) {
            throw new Error(`MoveCall: Package ${cmd.packageId} not found on ${state.network}.`);
          }
          const mod = pkg.modules.find((m) => m.name === cmd.module);
          if (!mod) {
            throw new Error(`MoveCall: Module \`${cmd.module}\` not found in package ${cmd.packageId}.`);
          }
          const fn = mod.functions.find((f) => f.name === cmd.function);
          if (!fn) {
            throw new Error(`MoveCall: Function \`${cmd.module}::${cmd.function}\` not found.`);
          }

          // Special native NEB transfer helper (`0x2::neb::transfer_neb`)
          if (cmd.packageId === padSystemId('2') && cmd.module === 'neb' && cmd.function === 'transfer_neb') {
            const recipient = String(cmd.args[0] || '');
            const amountNeb = Number(cmd.args[1] || 0);
            if (!recipient.startsWith('0x') || amountNeb <= 0) {
              throw new Error('transfer_neb: Valid recipient address and positive NEB amount required.');
            }
            const amountMist = Math.round(amountNeb * MIST_PER_NEB);
            const activeBalance = Number(gasCoin.fields.balance || 0);
            if (activeBalance < amountMist + 2_000_000) {
              throw new Error(`transfer_neb: Insufficient balance to transfer ${amountNeb} NEB + gas.`);
            }
            gasCoin.fields.balance = activeBalance - amountMist;
            const sentCoin = this.createCoinObject(state, recipient, amountMist, txDigest, timestamp);
            createdObjectIds.push(sentCoin.objectId);
            storageCost += 988_000;
            computationCost += 320_000;
            events.push({
              id: `${txDigest}:${events.length}`,
              packageId: padSystemId('2'),
              module: 'neb',
              type: '0x2::neb::TransferEvent',
              sender,
              parsedJson: {
                from: sender,
                to: recipient,
                amount_mist: amountMist,
                coin_object_id: sentCoin.objectId,
              },
            });
            continue;
          }

          // Execute Move AST interpreter for user & template Move modules
          const execRes = this.executeMoveAst({
            state,
            pkg,
            moduleName: cmd.module,
            fnDef: fn,
            args: cmd.args,
            sender,
            txDigest,
            timestamp,
          });

          if (execRes.touchedShared) touchesSharedObject = true;
          execRes.inputIds.forEach((id) => inputObjectIds.add(id));
          execRes.createdIds.forEach((id) => createdObjectIds.push(id));
          execRes.mutatedIds.forEach((id) => mutatedObjectIds.add(id));
          execRes.events.forEach((ev, idx) =>
            events.push({ ...ev, id: `${txDigest}:${events.length + idx}` })
          );
          storageCost += execRes.createdIds.length * 1_120_000;
          computationCost += 580_000 + execRes.mutatedIds.length * 140_000;
        }
      }
    } catch (err) {
      status = 'failure';
      errorMessage = err instanceof Error ? err.message : 'Move VM execution aborted.';
      // Atomic rollback of mutated state, keep gas deduction
      state.objects = snapshot;
      state.packages = pkgSnapshot;
      createdObjectIds.length = 0;
      deletedObjectIds.length = 0;
      mutatedObjectIds.clear();
      events.length = 0;
    }

    // Settle net gas against sender's gasCoin
    const nonRefundableStorageFee = Math.round(storageCost * 0.01);
    const netGasUsed = Math.max(
      computationCost + nonRefundableStorageFee,
      computationCost + storageCost - storageRebate
    );

    const activeGasCoin = state.objects.get(gasCoin.objectId);
    if (activeGasCoin) {
      const prevBal = Number(activeGasCoin.fields.balance || 0);
      const deductedMist = Math.min(prevBal, netGasUsed);
      activeGasCoin.fields.balance = prevBal - deductedMist;
      activeGasCoin.version += 1;
      activeGasCoin.previousTransaction = txDigest;
      activeGasCoin.updatedAt = timestamp;
      activeGasCoin.digest = makeDigest(`${activeGasCoin.objectId}:${activeGasCoin.version}:${timestamp}`);
      mutatedObjectIds.add(activeGasCoin.objectId);
      state.totalBurnedNeb = Number((state.totalBurnedNeb + deductedMist / MIST_PER_NEB).toFixed(6));
    }

    state.checkpointHeight += 1;
    state.totalTransactions += 1;
    state.totalSupplyNeb = this.computeCurrentSupplyNeb(state);
    if (touchesSharedObject) {
      state.dagRound += 1;
    }

    const tx: NebulaTransaction = {
      digest: txDigest,
      network: state.network,
      sender,
      checkpoint: state.checkpointHeight,
      epoch: state.epoch,
      timestamp,
      executionPath: touchesSharedObject ? 'Consensus' : 'FastPath',
      dagRound: touchesSharedObject ? state.dagRound : undefined,
      status,
      error: errorMessage,
      kind: 'ProgrammableTransaction',
      commands,
      inputObjectIds: Array.from(inputObjectIds),
      createdObjectIds,
      mutatedObjectIds: Array.from(mutatedObjectIds),
      deletedObjectIds,
      events,
      gas: {
        computationCost,
        storageCost,
        storageRebate,
        nonRefundableStorageFee,
        netGasUsed,
        gasPrice: state.referenceGasPrice,
        gasBudget,
      },
      signature: explicitSignature || this.signPayload(sender, txDigest),
    };

    state.transactions.unshift(tx);
    if (!skipCheckpointAppend) {
      this.recordTxCheckpoint(state, tx);
      ledgerDb.syncObjectsMap(state.network, state.objects);
      for (const pkgId of createdPackages) {
        const pkg = state.packages.get(pkgId);
        if (pkg) ledgerDb.savePackage(state.network, pkg);
      }
      ledgerDb.saveTransaction(state.network, tx);
      this.persistNetworkMeta(state);
    }

    return { tx, createdPackages };
  }

  private executeMoveAst(params: {
    state: NetworkState;
    pkg: MovePackage;
    moduleName: string;
    fnDef: MovePackage['modules'][number]['functions'][number];
    args: unknown[];
    sender: string;
    txDigest: string;
    timestamp: number;
  }) {
    const { state, pkg, moduleName, fnDef, args, sender, txDigest, timestamp } = params;
    const body = extractFunctionBody(pkg.sourceCode, moduleName, fnDef.name);
    if (body === null) {
      throw new Error(`Could not locate function body for ${moduleName}::${fnDef.name}`);
    }

    const nonCtxParams = fnDef.params.filter((p) => !p.isTxContext);
    const env: Record<string, unknown> = {};
    const objectEnv: Record<string, NebulaObject> = {};
    const inputIds: string[] = [];
    const createdIds: string[] = [];
    const mutatedIds: string[] = [];
    const events: Omit<NebulaEvent, 'id'>[] = [];
    let touchedShared = false;

    // Bind input parameters
    for (let i = 0; i < nonCtxParams.length; i++) {
      const p = nonCtxParams[i];
      const rawVal = args[i];
      const isRef = p.type.includes('&');
      if (isRef) {
        const objId = String(rawVal || '').trim();
        const obj = state.objects.get(objId);
        if (!obj) {
          throw new Error(`Input object \`${p.name}\` (${objId || 'empty'}) not found on ${state.network}.`);
        }
        if (obj.owner.kind === 'Shared') {
          touchedShared = true;
        } else if (obj.owner.kind === 'AddressOwner') {
          if (obj.owner.address.toLowerCase() !== sender.toLowerCase()) {
            throw new Error(`Signer ${sender.slice(0, 10)}... does not own object ${objId}.`);
          }
        }
        inputIds.push(obj.objectId);
        objectEnv[p.name] = obj;
        env[p.name] = obj.fields;
      } else if (p.type.includes('u64') || p.type.includes('u128') || p.type.includes('u8')) {
        const num = Number(rawVal);
        if (Number.isNaN(num)) {
          throw new Error(`Parameter \`${p.name}\` expects integer type ${p.type}.`);
        }
        env[p.name] = num;
      } else if (p.type === 'bool') {
        env[p.name] = rawVal === true || rawVal === 'true';
      } else {
        env[p.name] = rawVal !== undefined ? String(rawVal) : '';
      }
    }

    const evalExpr = (rawExpr: string): unknown => {
      const expr = rawExpr.trim();
      if (expr === 'true') return true;
      if (expr === 'false') return false;
      if (/^\d+$/.test(expr)) return Number(expr);
      if ((expr.startsWith('"') && expr.endsWith('"')) || (expr.startsWith("'") && expr.endsWith("'"))) {
        return expr.slice(1, -1);
      }
      if (expr === 'tx_context::sender(ctx)') return sender;
      if (expr.startsWith('object::uid_to_address(&') && expr.endsWith(')')) {
        const varRef = expr.slice('object::uid_to_address(&'.length, -1).trim();
        const [rootVar] = varRef.split('.');
        return objectEnv[rootVar]?.objectId || makeHexId();
      }
      if (expr.startsWith('object::new(ctx)')) {
        return makeHexId();
      }

      // Arithmetic & boolean expression evaluator (pure recursive-descent, zero eval)
      if (/[+\-*/<>]|<=|>=|==/.test(expr)) {
        const resolved = expr.replace(
          /([a-zA-Z_][a-zA-Z0-9_]*)\.([a-zA-Z_][a-zA-Z0-9_]*)|([a-zA-Z_][a-zA-Z0-9_]*)/g,
          (m, objN, fieldN, ident) => {
            if (objN && fieldN) {
              const target =
                objectEnv[objN]?.fields[fieldN] ??
                (env[objN] as Record<string, unknown> | undefined)?.[fieldN];
              return typeof target === 'number' || typeof target === 'boolean'
                ? String(target)
                : m;
            }
            if (ident && ident in env) {
              const v = env[ident];
              return typeof v === 'number' || typeof v === 'boolean' ? String(v) : m;
            }
            return m;
          }
        );
        const evaluated = safeEvalMathAndBool(resolved);
        if (evaluated !== undefined) {
          return evaluated;
        }
      }

      // Field access obj.field
      if (/^[a-zA-Z_][a-zA-Z0-9_]*\.[a-zA-Z_][a-zA-Z0-9_]*$/.test(expr)) {
        const [oName, fName] = expr.split('.');
        if (objectEnv[oName]) return objectEnv[oName].fields[fName];
        if (env[oName] && typeof env[oName] === 'object') {
          return (env[oName] as Record<string, unknown>)[fName];
        }
      }

      if (expr in env) return env[expr];
      return expr;
    };

    const runBlock = (blockText: string) => {
      // Split top-level statements by `;` respecting `{ ... }`
      const statements: string[] = [];
      let cur = '';
      let depth = 0;
      for (let i = 0; i < blockText.length; i++) {
        const ch = blockText[i];
        if (ch === '{') depth++;
        if (ch === '}') depth--;
        if (ch === ';' && depth === 0) {
          if (cur.trim()) statements.push(cur.trim());
          cur = '';
        } else {
          cur += ch;
        }
      }
      if (cur.trim()) statements.push(cur.trim());

      for (const stmt of statements) {
        // 1. assert!(cond, code)
        const assertMatch = /^assert!\s*\(([^,]+),\s*([^)]+)\)$/.exec(stmt);
        if (assertMatch) {
          const cond = evalExpr(assertMatch[1]);
          if (!cond) {
            throw new Error(`MoveAbort(${moduleName}::${fnDef.name}, ${assertMatch[2].trim()})`);
          }
          continue;
        }

        // 2. if (cond) { ... } else { ... }
        const ifMatch = /^if\s*\(([^)]+)\)\s*\{([\s\S]*)\}(?:\s*else\s*\{([\s\S]*)\})?$/.exec(stmt);
        if (ifMatch) {
          const cond = Boolean(evalExpr(ifMatch[1]));
          if (cond) {
            runBlock(ifMatch[2]);
          } else if (ifMatch[3]) {
            runBlock(ifMatch[3]);
          }
          continue;
        }

        // 3. let var = Struct { ... }
        const letStructMatch = /^let\s+(?:mut\s+)?([a-zA-Z_][a-zA-Z0-9_]*)\s*=\s*([A-Z][a-zA-Z0-9_]*)\s*\{([\s\S]*)\}$/.exec(stmt);
        if (letStructMatch) {
          const varName = letStructMatch[1];
          const structName = letStructMatch[2];
          const fieldsRaw = letStructMatch[3];
          const newId = makeHexId();
          const fieldsObj: Record<string, unknown> = {};

          const pairs = fieldsRaw.split(',').map((s) => s.trim()).filter(Boolean);
          for (const pair of pairs) {
            const cIdx = pair.indexOf(':');
            if (cIdx === -1) continue;
            const k = pair.slice(0, cIdx).trim();
            const v = pair.slice(cIdx + 1).trim();
            if (k === 'id') continue;
            fieldsObj[k] = evalExpr(v);
          }

          const newObj: NebulaObject = {
            objectId: newId,
            version: 1,
            digest: makeDigest(`${newId}:${timestamp}`),
            type: `${pkg.packageId}::${moduleName}::${structName}`,
            owner: { kind: 'AddressOwner', address: sender },
            storageRebate: 1_120_000,
            previousTransaction: txDigest,
            fields: fieldsObj,
            createdAt: timestamp,
            updatedAt: timestamp,
          };
          objectEnv[varName] = newObj;
          env[varName] = newObj.fields;
          continue;
        }

        // 4. let var = expr
        const letExprMatch = /^let\s+(?:mut\s+)?([a-zA-Z_][a-zA-Z0-9_]*)\s*=\s*([\s\S]+)$/.exec(stmt);
        if (letExprMatch) {
          env[letExprMatch[1]] = evalExpr(letExprMatch[2]);
          continue;
        }

        // 5. obj.field = expr
        const assignMatch = /^([a-zA-Z_][a-zA-Z0-9_]*)\.([a-zA-Z_][a-zA-Z0-9_]*)\s*=\s*([\s\S]+)$/.exec(stmt);
        if (assignMatch) {
          const objVar = assignMatch[1];
          const fieldName = assignMatch[2];
          const val = evalExpr(assignMatch[3]);
          const targetObj = objectEnv[objVar];
          if (targetObj) {
            targetObj.fields[fieldName] = val;
            targetObj.version += 1;
            targetObj.previousTransaction = txDigest;
            targetObj.updatedAt = timestamp;
            targetObj.digest = makeDigest(`${targetObj.objectId}:${targetObj.version}:${timestamp}`);
            if (!mutatedIds.includes(targetObj.objectId) && !createdIds.includes(targetObj.objectId)) {
              mutatedIds.push(targetObj.objectId);
            }
          }
          continue;
        }

        // 6. transfer::public_transfer(var, recipient) or transfer::transfer(var, recipient)
        const transferMatch = /^transfer::(?:public_)?transfer\s*\(\s*([a-zA-Z_][a-zA-Z0-9_]*)\s*,\s*([^)]+)\)$/.exec(stmt);
        if (transferMatch) {
          const varName = transferMatch[1];
          const recipient = String(evalExpr(transferMatch[2]));
          const targetObj = objectEnv[varName];
          if (targetObj) {
            targetObj.owner = { kind: 'AddressOwner', address: recipient };
            state.objects.set(targetObj.objectId, targetObj);
            if (!createdIds.includes(targetObj.objectId)) createdIds.push(targetObj.objectId);
          }
          continue;
        }

        // 7. transfer::share_object(var)
        const shareMatch = /^transfer::(?:public_)?share_object\s*\(\s*([a-zA-Z_][a-zA-Z0-9_]*)\s*\)$/.exec(stmt);
        if (shareMatch) {
          const varName = shareMatch[1];
          const targetObj = objectEnv[varName];
          if (targetObj) {
            targetObj.owner = { kind: 'Shared', initialSharedVersion: targetObj.version };
            state.objects.set(targetObj.objectId, targetObj);
            if (!createdIds.includes(targetObj.objectId)) createdIds.push(targetObj.objectId);
          }
          continue;
        }

        // 8. transfer::freeze_object(var)
        const freezeMatch = /^transfer::(?:public_)?freeze_object\s*\(\s*([a-zA-Z_][a-zA-Z0-9_]*)\s*\)$/.exec(stmt);
        if (freezeMatch) {
          const varName = freezeMatch[1];
          const targetObj = objectEnv[varName];
          if (targetObj) {
            targetObj.owner = { kind: 'Immutable' };
            state.objects.set(targetObj.objectId, targetObj);
            if (!createdIds.includes(targetObj.objectId)) createdIds.push(targetObj.objectId);
          }
          continue;
        }

        // 9. event::emit(EventStruct { ... })
        const eventMatch = /^event::emit\s*\(\s*([A-Z][a-zA-Z0-9_]*)\s*\{([\s\S]*)\}\s*\)$/.exec(stmt);
        if (eventMatch) {
          const evName = eventMatch[1];
          const pairs = eventMatch[2].split(',').map((s) => s.trim()).filter(Boolean);
          const parsedJson: Record<string, unknown> = {};
          for (const pair of pairs) {
            const cIdx = pair.indexOf(':');
            if (cIdx === -1) continue;
            const k = pair.slice(0, cIdx).trim();
            const v = pair.slice(cIdx + 1).trim();
            parsedJson[k] = evalExpr(v);
          }
          events.push({
            packageId: pkg.packageId,
            module: moduleName,
            type: `${pkg.packageId}::${moduleName}::${evName}`,
            sender,
            parsedJson,
          });
        }
      }
    };

    runBlock(body);

    return {
      touchedShared,
      inputIds,
      createdIds,
      mutatedIds,
      events,
    };
  }

  public getAdminSnapshot(network: NetworkId) {
    const state = this.getNetworkState(network);
    const sysState = state.objects.get(padSystemId('5'));
    const treasuryWallet = Array.from(this.wallets.values())[1]?.account || null;
    const treasurySummary = treasuryWallet
      ? this.getAddressSummary(network, treasuryWallet.address)
      : null;
    const currentSupplyNeb = this.computeCurrentSupplyNeb(state);
    state.totalSupplyNeb = currentSupplyNeb;

    return {
      network: state.network,
      epoch: state.epoch,
      referenceGasPrice: state.referenceGasPrice,
      faucetAvailable: state.faucetAvailable,
      safeMode: Boolean(sysState?.fields?.safe_mode),
      systemStateObjectId: padSystemId('5'),
      validators: state.validators,
      supply: {
        maxSupplyNeb: state.maxSupplyNeb,
        currentSupplyNeb,
        totalSupplyNeb: currentSupplyNeb,
        totalMintedNeb: Number(state.totalMintedNeb.toFixed(4)),
        totalBurnedNeb: Number(state.totalBurnedNeb.toFixed(4)),
      },
      treasury: treasurySummary
        ? {
            label: treasuryWallet!.label,
            address: treasurySummary.address,
            balanceNeb: treasurySummary.totalBalanceNeb,
          }
        : null,
    };
  }

  public advanceEpoch(network: NetworkId) {
    const state = this.getNetworkState(network);
    const now = Date.now();
    state.epoch += 1;
    state.epochStartMs = now;
    state.checkpointHeight += 1;
    state.dagRound += 1;
    state.totalTransactions += 1;

    // Distribute staking rewards capped strictly at maxSupplyNeb and activate pending validators
    const remainingCap = Math.max(0, state.maxSupplyNeb - this.computeCurrentSupplyNeb(state));
    let distributedRewards = 0;
    for (const v of state.validators) {
      if (v.status === 'Pending') {
        v.status = 'Active';
      }
      const rawReward = Math.round(v.stakingPoolNeb * (v.apy / 100 / 365));
      const rewardNeb = Math.min(rawReward, Math.max(0, Math.floor(remainingCap - distributedRewards)));
      v.stakingPoolNeb += rewardNeb;
      distributedRewards += rewardNeb;
      v.nextEpochStake = Math.round(v.stakingPoolNeb * 1.004);
      v.dagRoundsCommitted += 120;
    }
    state.totalMintedNeb = Number((state.totalMintedNeb + distributedRewards).toFixed(4));
    state.totalSupplyNeb = this.computeCurrentSupplyNeb(state);

    // Rebalance voting power to sum to 10,000 bps
    const activeVals = state.validators.filter((v) => v.status === 'Active');
    const totalStake = activeVals.reduce((s, v) => s + v.stakingPoolNeb, 0);
    if (totalStake > 0) {
      for (const v of activeVals) {
        v.votingPower = Math.max(10, Math.round((v.stakingPoolNeb / totalStake) * 10000));
      }
    }

    const sysObj = state.objects.get(padSystemId('5'));
    if (sysObj) {
      sysObj.version += 1;
      sysObj.fields.epoch = state.epoch;
      sysObj.updatedAt = now;
    }

    const digest = makeDigest(`epoch-${network}-${state.epoch}-${now}`);
    const tx: NebulaTransaction = {
      digest,
      network,
      sender: padSystemId('0'),
      checkpoint: state.checkpointHeight,
      epoch: state.epoch,
      timestamp: now,
      executionPath: 'Consensus',
      dagRound: state.dagRound,
      status: 'success',
      kind: 'ConsensusCommitPrologue',
      commands: [],
      inputObjectIds: [padSystemId('5')],
      createdObjectIds: [],
      mutatedObjectIds: [padSystemId('5')],
      deletedObjectIds: [],
      events: [
        {
          id: `${digest}:0`,
          packageId: padSystemId('2'),
          module: 'nebula_system',
          type: '0x2::nebula_system::EpochAdvancedEvent',
          sender: padSystemId('0'),
          parsedJson: {
            new_epoch: state.epoch,
            active_validators: activeVals.length,
            reference_gas_price: state.referenceGasPrice,
          },
        },
      ],
      gas: {
        computationCost: 0,
        storageCost: 0,
        storageRebate: 0,
        nonRefundableStorageFee: 0,
        netGasUsed: 0,
        gasPrice: state.referenceGasPrice,
        gasBudget: 0,
      },
      signature: '0x00',
    };

    state.transactions.unshift(tx);
    this.recordTxCheckpoint(state, tx);
    ledgerDb.saveTransaction(state.network, tx);
    if (sysObj) ledgerDb.upsertObject(state.network, sysObj);
    ledgerDb.saveValidators(state.network, state.validators);
    this.persistNetworkMeta(state);
    return this.getAdminSnapshot(network);
  }

  public setReferenceGasPrice(network: NetworkId, gasPriceMist: number) {
    const state = this.getNetworkState(network);
    const cleanPrice = Math.min(100_000, Math.max(100, Math.round(gasPriceMist)));
    state.referenceGasPrice = cleanPrice;
    const sysObj = state.objects.get(padSystemId('5'));
    if (sysObj) {
      sysObj.version += 1;
      sysObj.fields.reference_gas_price = cleanPrice;
      sysObj.updatedAt = Date.now();
      ledgerDb.upsertObject(state.network, sysObj);
    }
    this.persistNetworkMeta(state);
    return this.getAdminSnapshot(network);
  }

  public toggleSafeMode(network: NetworkId, enabled: boolean) {
    const state = this.getNetworkState(network);
    const sysObj = state.objects.get(padSystemId('5'));
    if (sysObj) {
      sysObj.version += 1;
      sysObj.fields.safe_mode = enabled;
      sysObj.updatedAt = Date.now();
      ledgerDb.upsertObject(state.network, sysObj);
    }
    return this.getAdminSnapshot(network);
  }

  public toggleFaucet(network: NetworkId, enabled: boolean) {
    const state = this.getNetworkState(network);
    if (network === 'mainnet' && enabled) {
      throw new Error('Faucet cannot be enabled on Mainnet.');
    }
    state.faucetAvailable = enabled;
    this.persistNetworkMeta(state);
    return this.getAdminSnapshot(network);
  }

  public addValidator(
    network: NetworkId,
    params: { name: string; commissionRate: number; stakingPoolNeb: number; gasPriceQuote: number }
  ) {
    const state = this.getNetworkState(network);
    const name = params.name.trim();
    if (!name) {
      throw new Error('Validator name is required.');
    }
    const stake = Math.max(100_000, Math.round(params.stakingPoolNeb || 1_000_000));
    const commission = Math.min(25, Math.max(0, Number(params.commissionRate) || 3));
    const gasQuote = Math.min(50_000, Math.max(100, Math.round(params.gasPriceQuote || state.referenceGasPrice)));

    const valAddress = makeHexId(`validator:${network}:${name}:${Date.now()}`);
    const newVal: ValidatorInfo = {
      address: valAddress,
      name,
      description: `Operator-provisioned Nebula DAG validator node on Nebula ${network}.`,
      publicKeyHex: this.getValidatorKeypair(network, valAddress).publicKeyHex,
      votingPower: 0,
      stakingPoolNeb: stake,
      commissionRate: commission,
      apy: 3.4,
      gasPriceQuote: gasQuote,
      nextEpochStake: Math.round(stake * 1.005),
      dagRoundsCommitted: 0,
      status: 'Active',
    };

    state.validators.push(newVal);
    const activeVals = state.validators.filter((v) => v.status === 'Active');
    const totalStake = activeVals.reduce((s, v) => s + v.stakingPoolNeb, 0);
    for (const v of activeVals) {
      v.votingPower = Math.max(10, Math.round((v.stakingPoolNeb / totalStake) * 10000));
    }

    ledgerDb.saveValidators(state.network, state.validators);
    return this.getAdminSnapshot(network);
  }

  public setValidatorStatus(network: NetworkId, validatorAddress: string, status: 'Active' | 'Pending') {
    const state = this.getNetworkState(network);
    const val = state.validators.find((v) => v.address === validatorAddress);
    if (!val) {
      throw new Error('Validator not found.');
    }
    val.status = status;
    const activeVals = state.validators.filter((v) => v.status === 'Active');
    const totalStake = activeVals.reduce((s, v) => s + v.stakingPoolNeb, 0);
    for (const v of state.validators) {
      v.votingPower =
        v.status === 'Active' && totalStake > 0
          ? Math.max(10, Math.round((v.stakingPoolNeb / totalStake) * 10000))
          : 0;
    }
    ledgerDb.saveValidators(state.network, state.validators);
    return this.getAdminSnapshot(network);
  }

  public mintNativeSupply(network: NetworkId, recipientAddress: string, amountNeb: number) {
    const state = this.getNetworkState(network);
    const recipient = recipientAddress.trim();
    if (!recipient.startsWith('0x') || recipient.length < 10) {
      throw new Error('Valid 0x... recipient address is required.');
    }
    if (!Number.isFinite(amountNeb) || amountNeb <= 0) {
      throw new Error('Mint amount must be greater than 0 NEB.');
    }
    const currentSupply = this.computeCurrentSupplyNeb(state);
    if (currentSupply + amountNeb > state.maxSupplyNeb) {
      throw new Error(
        `Mint rejected: ${(currentSupply + amountNeb).toLocaleString()} NEB exceeds Max Supply cap (${state.maxSupplyNeb.toLocaleString()} NEB).`
      );
    }

    const now = Date.now();
    const txDigest = makeDigest(`admin-mint:${network}:${recipient}:${now}:${Math.random()}`);
    const amountMist = Math.round(amountNeb * MIST_PER_NEB);
    const coin = this.createCoinObject(state, recipient, amountMist, txDigest, now);

    state.checkpointHeight += 1;
    state.totalTransactions += 1;
    state.totalMintedNeb = Number((state.totalMintedNeb + amountNeb).toFixed(4));
    state.totalSupplyNeb = this.computeCurrentSupplyNeb(state);

    const tx: NebulaTransaction = {
      digest: txDigest,
      network,
      sender: padSystemId('0'),
      checkpoint: state.checkpointHeight,
      epoch: state.epoch,
      timestamp: now,
      executionPath: 'Consensus',
      dagRound: state.dagRound,
      status: 'success',
      kind: 'ProgrammableTransaction',
      commands: [
        {
          kind: 'TransferObjects',
          objectIds: [coin.objectId],
          recipient,
        },
      ],
      inputObjectIds: [padSystemId('5')],
      createdObjectIds: [coin.objectId],
      mutatedObjectIds: [],
      deletedObjectIds: [],
      events: [
        {
          id: `${txDigest}:0`,
          packageId: padSystemId('2'),
          module: 'treasury',
          type: '0x2::treasury::TreasuryMint',
          sender: padSystemId('0'),
          parsedJson: {
            recipient,
            amount_neb: amountNeb,
            amount_mist: amountMist,
            new_current_supply_neb: state.totalSupplyNeb,
            max_supply_neb: state.maxSupplyNeb,
          },
        },
      ],
      gas: {
        computationCost: 0,
        storageCost: 0,
        storageRebate: 0,
        nonRefundableStorageFee: 0,
        netGasUsed: 0,
        gasPrice: state.referenceGasPrice,
        gasBudget: 0,
      },
      signature: this.signPayload(padSystemId('0'), txDigest),
    };

    state.transactions.unshift(tx);
    this.recordTxCheckpoint(state, tx);
    ledgerDb.upsertObject(state.network, coin);
    ledgerDb.saveTransaction(state.network, tx);
    this.persistNetworkMeta(state);
    return this.getAdminSnapshot(network);
  }

  public burnTreasurySupply(network: NetworkId, amountNeb: number) {
    const state = this.getNetworkState(network);
    if (!Number.isFinite(amountNeb) || amountNeb <= 0) {
      throw new Error('Burn amount must be greater than 0 NEB.');
    }
    const treasuryWallet = Array.from(this.wallets.values())[1]?.account;
    if (!treasuryWallet) {
      throw new Error('Protocol Treasury wallet is not initialized.');
    }

    const burnMist = Math.round(amountNeb * MIST_PER_NEB);
    const treasuryCoins = Array.from(state.objects.values())
      .filter(
        (o) =>
          o.type === '0x2::coin::Coin<0x2::neb::NEB>' &&
          o.owner.kind === 'AddressOwner' &&
          o.owner.address.toLowerCase() === treasuryWallet.address.toLowerCase()
      )
      .sort((a, b) => Number(b.fields.balance || 0) - Number(a.fields.balance || 0));

    const totalTreasuryMist = treasuryCoins.reduce((sum, c) => sum + Number(c.fields.balance || 0), 0);
    if (burnMist > totalTreasuryMist) {
      throw new Error(
        `Insufficient Protocol Treasury balance (${(totalTreasuryMist / MIST_PER_NEB).toLocaleString()} NEB available).`
      );
    }

    const now = Date.now();
    const txDigest = makeDigest(`admin-burn:${network}:${now}:${Math.random()}`);
    let remaining = burnMist;
    const mutatedIds: string[] = [];
    const deletedIds: string[] = [];

    for (const coin of treasuryCoins) {
      if (remaining <= 0) break;
      const bal = Number(coin.fields.balance || 0);
      if (bal <= remaining) {
        remaining -= bal;
        state.objects.delete(coin.objectId);
        deletedIds.push(coin.objectId);
      } else {
        coin.fields.balance = bal - remaining;
        coin.version += 1;
        coin.previousTransaction = txDigest;
        coin.updatedAt = now;
        coin.digest = makeDigest(`${coin.objectId}:${coin.version}:${now}`);
        mutatedIds.push(coin.objectId);
        remaining = 0;
      }
    }

    state.checkpointHeight += 1;
    state.totalTransactions += 1;
    state.totalBurnedNeb = Number((state.totalBurnedNeb + amountNeb).toFixed(4));
    state.totalSupplyNeb = this.computeCurrentSupplyNeb(state);

    const tx: NebulaTransaction = {
      digest: txDigest,
      network,
      sender: treasuryWallet.address,
      checkpoint: state.checkpointHeight,
      epoch: state.epoch,
      timestamp: now,
      executionPath: 'Consensus',
      dagRound: state.dagRound,
      status: 'success',
      kind: 'ProgrammableTransaction',
      commands: [],
      inputObjectIds: [...mutatedIds, ...deletedIds],
      createdObjectIds: [],
      mutatedObjectIds: mutatedIds,
      deletedObjectIds: deletedIds,
      events: [
        {
          id: `${txDigest}:0`,
          packageId: padSystemId('2'),
          module: 'treasury',
          type: '0x2::treasury::TreasuryBurn',
          sender: treasuryWallet.address,
          parsedJson: {
            treasury: treasuryWallet.address,
            amount_neb: amountNeb,
            amount_mist: burnMist,
            new_current_supply_neb: state.totalSupplyNeb,
          },
        },
      ],
      gas: {
        computationCost: 0,
        storageCost: 0,
        storageRebate: 0,
        nonRefundableStorageFee: 0,
        netGasUsed: 0,
        gasPrice: state.referenceGasPrice,
        gasBudget: 0,
      },
      signature: this.signPayload(treasuryWallet.address, txDigest),
    };

    state.transactions.unshift(tx);
    this.recordTxCheckpoint(state, tx);
    ledgerDb.syncObjectsMap(state.network, state.objects);
    ledgerDb.saveTransaction(state.network, tx);
    this.persistNetworkMeta(state);
    return this.getAdminSnapshot(network);
  }

  public setMaxSupply(network: NetworkId, newMaxSupplyNeb: number) {
    const state = this.getNetworkState(network);
    if (!Number.isFinite(newMaxSupplyNeb) || newMaxSupplyNeb <= 0) {
      throw new Error('Max supply must be a positive number.');
    }
    const cleanCap = Math.round(newMaxSupplyNeb);
    const currentSupply = this.computeCurrentSupplyNeb(state);
    if (cleanCap < currentSupply) {
      throw new Error(
        `Max supply (${cleanCap.toLocaleString()} NEB) cannot be lower than current circulating supply (${currentSupply.toLocaleString()} NEB).`
      );
    }
    state.maxSupplyNeb = cleanCap;
    this.persistNetworkMeta(state);
    return this.getAdminSnapshot(network);
  }

  public getLightSyncBundle(network: NetworkId) {
    const state = this.getNetworkState(network);
    const peers = Array.from(state.peers.values()).sort((a, b) => b.lastSeenAt - a.lastSeenAt);
    return {
      network: state.network,
      chainId: state.chainId,
      epoch: state.epoch,
      checkpointHeight: state.checkpointHeight,
      quorumThresholdBps: 6667,
      validators: state.validators,
      checkpoints: state.checkpoints.slice(0, 6),
      peers,
    };
  }

  public registerPeerHeartbeat(
    network: NetworkId,
    payload: {
      peerId: string;
      label: string;
      publicKeyHex: string;
      deviceType: 'mobile' | 'desktop';
      verifiedCheckpoint: number;
      verifiedDigest: string;
      verifiedQuorumBps: number;
      timestamp: number;
      signatureHex: string;
    }
  ): LightPeerNode[] {
    const state = this.getNetworkState(network);
    const cleanPub = payload.publicKeyHex.replace(/^0x/, '').toLowerCase();
    const cleanSig = payload.signatureHex.replace(/^0x/, '').toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(cleanPub) || !/^[0-9a-f]{128}$/.test(cleanSig)) {
      throw new Error('Invalid Ed25519 key or signature format for peer heartbeat.');
    }

    const rawPub = Buffer.from(cleanPub, 'hex');
    const expectedPeerId = 'peer_' + sha256Hex(rawPub).slice(0, 16);
    if (payload.peerId !== expectedPeerId) {
      throw new Error('Peer ID does not match Ed25519 public key.');
    }

    if (Math.abs(Date.now() - payload.timestamp) > 5 * 60 * 1000) {
      throw new Error('Peer attestation timestamp expired.');
    }

    const canonicalMsg = `nebula-peer:${network}:${payload.peerId}:${payload.verifiedCheckpoint}:${payload.verifiedDigest}:${payload.verifiedQuorumBps}:${payload.timestamp}`;
    const spkiPrefix = Buffer.from('302a300506032b6570032100', 'hex');
    const pubKeyObj = crypto.createPublicKey({
      key: Buffer.concat([spkiPrefix, rawPub]),
      format: 'der',
      type: 'spki',
    });

    const verified = crypto.verify(
      null,
      Buffer.from(canonicalMsg),
      pubKeyObj,
      Buffer.from(cleanSig, 'hex')
    );
    if (!verified) {
      throw new Error('Invalid Ed25519 peer attestation signature.');
    }

    const cleanLabel = payload.label.trim().slice(0, 32) || expectedPeerId;
    const node: LightPeerNode = {
      peerId: expectedPeerId,
      label: cleanLabel,
      publicKeyHex: '0x' + cleanPub,
      deviceType: payload.deviceType === 'mobile' ? 'mobile' : 'desktop',
      network,
      verifiedCheckpoint: Number(payload.verifiedCheckpoint),
      verifiedDigest: String(payload.verifiedDigest),
      verifiedQuorumBps: Number(payload.verifiedQuorumBps),
      lastSeenAt: Date.now(),
      signatureHex: '0x' + cleanSig,
    };

    state.peers.set(node.peerId, node);
    ledgerDb.savePeer(network, node);
    return Array.from(state.peers.values()).sort((a, b) => b.lastSeenAt - a.lastSeenAt);
  }

  public resetDevnet() {
    this.bootstrapNetwork('devnet');
    return this.getAdminSnapshot('devnet');
  }
}

export const nebulaEngine = new NebulaEngine();
