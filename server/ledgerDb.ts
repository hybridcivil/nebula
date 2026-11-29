import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type {
  Checkpoint,
  LightPeerNode,
  MovePackage,
  NebulaObject,
  NebulaTransaction,
  NetworkId,
  ValidatorInfo,
  WalletAccount,
} from '../src/shared/nebulaTypes.ts';

export interface PersistedNetworkMeta {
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
}

export interface PersistedWalletRow {
  account: WalletAccount;
  privateKeyPem: string | null;
}

export interface AdminCredentialRow {
  saltHex: string;
  hashHex: string;
}

function resolveDefaultDbPath(): string {
  const custom = process.env.NEBULA_DB_PATH?.trim();
  if (custom) {
    return path.resolve(custom);
  }
  if (process.env.VERCEL === '1' || process.env.VERCEL_ENV) {
    return path.join('/tmp', 'nebula.sqlite');
  }
  return path.resolve(process.cwd(), 'data', 'nebula.sqlite');
}

export class LedgerDatabase {
  private db: DatabaseSync;

  constructor(dbPath = resolveDefaultDbPath()) {
    const dir = path.dirname(dbPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA synchronous = NORMAL;');
    this.initSchema();
  }

  private initSchema() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS networks (
        network TEXT PRIMARY KEY,
        chain_id TEXT NOT NULL,
        epoch INTEGER NOT NULL,
        epoch_start_ms INTEGER NOT NULL,
        epoch_duration_ms INTEGER NOT NULL,
        checkpoint_height INTEGER NOT NULL,
        dag_round INTEGER NOT NULL,
        total_transactions INTEGER NOT NULL,
        reference_gas_price INTEGER NOT NULL,
        faucet_available INTEGER NOT NULL,
        max_supply_neb REAL NOT NULL DEFAULT 10000000000,
        total_supply_neb REAL NOT NULL,
        total_minted_neb REAL NOT NULL DEFAULT 0,
        total_burned_neb REAL NOT NULL DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS objects (
        network TEXT NOT NULL,
        object_id TEXT NOT NULL,
        version INTEGER NOT NULL,
        type TEXT NOT NULL,
        owner_kind TEXT NOT NULL,
        owner_address TEXT,
        updated_at INTEGER NOT NULL,
        data_json TEXT NOT NULL,
        PRIMARY KEY (network, object_id)
      );
      CREATE INDEX IF NOT EXISTS idx_objects_owner ON objects (network, owner_address);

      CREATE TABLE IF NOT EXISTS packages (
        network TEXT NOT NULL,
        package_id TEXT NOT NULL,
        published_at INTEGER NOT NULL,
        data_json TEXT NOT NULL,
        PRIMARY KEY (network, package_id)
      );

      CREATE TABLE IF NOT EXISTS transactions (
        network TEXT NOT NULL,
        digest TEXT NOT NULL,
        checkpoint INTEGER NOT NULL,
        timestamp INTEGER NOT NULL,
        sender TEXT NOT NULL,
        data_json TEXT NOT NULL,
        PRIMARY KEY (network, digest)
      );
      CREATE INDEX IF NOT EXISTS idx_tx_time ON transactions (network, timestamp DESC);

      CREATE TABLE IF NOT EXISTS checkpoints (
        network TEXT NOT NULL,
        sequence_number INTEGER NOT NULL,
        data_json TEXT NOT NULL,
        PRIMARY KEY (network, sequence_number)
      );
      CREATE INDEX IF NOT EXISTS idx_cp_seq ON checkpoints (network, sequence_number DESC);

      CREATE TABLE IF NOT EXISTS validators (
        network TEXT NOT NULL,
        address TEXT NOT NULL,
        data_json TEXT NOT NULL,
        PRIMARY KEY (network, address)
      );

      CREATE TABLE IF NOT EXISTS wallets (
        address TEXT PRIMARY KEY,
        label TEXT NOT NULL,
        public_key_hex TEXT NOT NULL,
        key_scheme TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        private_key_pem TEXT
      );

      CREATE TABLE IF NOT EXISTS admin_credentials (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        salt_hex TEXT NOT NULL,
        hash_hex TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS peers (
        network TEXT NOT NULL,
        peer_id TEXT NOT NULL,
        last_seen_at INTEGER NOT NULL,
        data_json TEXT NOT NULL,
        PRIMARY KEY (network, peer_id)
      );
      CREATE INDEX IF NOT EXISTS idx_peers_seen ON peers (network, last_seen_at DESC);
    `);

    const migrations = [
      'ALTER TABLE networks ADD COLUMN max_supply_neb REAL NOT NULL DEFAULT 10000000000',
      'ALTER TABLE networks ADD COLUMN total_minted_neb REAL NOT NULL DEFAULT 0',
      'ALTER TABLE networks ADD COLUMN total_burned_neb REAL NOT NULL DEFAULT 0',
    ];
    for (const sql of migrations) {
      try {
        this.db.exec(sql);
      } catch {
        // Column already exists
      }
    }
  }

  public hasNetwork(network: NetworkId): boolean {
    const row = this.db
      .prepare('SELECT network FROM networks WHERE network = ?')
      .get(network) as { network: string } | undefined;
    return Boolean(row);
  }

  public saveNetworkMeta(meta: PersistedNetworkMeta) {
    this.db
      .prepare(
        `INSERT OR REPLACE INTO networks (
          network, chain_id, epoch, epoch_start_ms, epoch_duration_ms,
          checkpoint_height, dag_round, total_transactions, reference_gas_price,
          faucet_available, max_supply_neb, total_supply_neb, total_minted_neb, total_burned_neb
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        meta.network,
        meta.chainId,
        meta.epoch,
        meta.epochStartMs,
        meta.epochDurationMs,
        meta.checkpointHeight,
        meta.dagRound,
        meta.totalTransactions,
        meta.referenceGasPrice,
        meta.faucetAvailable ? 1 : 0,
        meta.maxSupplyNeb,
        meta.totalSupplyNeb,
        meta.totalMintedNeb,
        meta.totalBurnedNeb
      );
  }

  public loadNetworkMeta(network: NetworkId): PersistedNetworkMeta | null {
    const row = this.db
      .prepare('SELECT * FROM networks WHERE network = ?')
      .get(network) as Record<string, unknown> | undefined;
    if (!row) return null;
    return {
      network: row.network as NetworkId,
      chainId: String(row.chain_id),
      epoch: Number(row.epoch),
      epochStartMs: Number(row.epoch_start_ms),
      epochDurationMs: Number(row.epoch_duration_ms),
      checkpointHeight: Number(row.checkpoint_height),
      dagRound: Number(row.dag_round),
      totalTransactions: Number(row.total_transactions),
      referenceGasPrice: Number(row.reference_gas_price),
      faucetAvailable: Number(row.faucet_available) === 1,
      maxSupplyNeb:
        row.max_supply_neb !== undefined && row.max_supply_neb !== null
          ? Number(row.max_supply_neb)
          : 10_000_000_000,
      totalSupplyNeb: Number(row.total_supply_neb),
      totalMintedNeb:
        row.total_minted_neb !== undefined && row.total_minted_neb !== null
          ? Number(row.total_minted_neb)
          : 0,
      totalBurnedNeb:
        row.total_burned_neb !== undefined && row.total_burned_neb !== null
          ? Number(row.total_burned_neb)
          : 0,
    };
  }

  public clearNetwork(network: NetworkId) {
    const tables = ['objects', 'packages', 'transactions', 'checkpoints', 'validators', 'networks'];
    for (const tbl of tables) {
      this.db.prepare(`DELETE FROM ${tbl} WHERE network = ?`).run(network);
    }
  }

  public upsertObject(network: NetworkId, obj: NebulaObject) {
    const ownerAddr = obj.owner.kind === 'AddressOwner' ? obj.owner.address : null;
    this.db
      .prepare(
        `INSERT OR REPLACE INTO objects (
          network, object_id, version, type, owner_kind, owner_address, updated_at, data_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        network,
        obj.objectId,
        obj.version,
        obj.type,
        obj.owner.kind,
        ownerAddr,
        obj.updatedAt,
        JSON.stringify(obj)
      );
  }

  public deleteObject(network: NetworkId, objectId: string) {
    this.db
      .prepare('DELETE FROM objects WHERE network = ? AND object_id = ?')
      .run(network, objectId);
  }

  public syncObjectsMap(network: NetworkId, objects: Map<string, NebulaObject>) {
    this.db.exec('BEGIN');
    try {
      this.db.prepare('DELETE FROM objects WHERE network = ?').run(network);
      const stmt = this.db.prepare(
        `INSERT INTO objects (
          network, object_id, version, type, owner_kind, owner_address, updated_at, data_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      );
      for (const obj of objects.values()) {
        const ownerAddr = obj.owner.kind === 'AddressOwner' ? obj.owner.address : null;
        stmt.run(
          network,
          obj.objectId,
          obj.version,
          obj.type,
          obj.owner.kind,
          ownerAddr,
          obj.updatedAt,
          JSON.stringify(obj)
        );
      }
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  public loadObjects(network: NetworkId): Map<string, NebulaObject> {
    const rows = this.db
      .prepare('SELECT data_json FROM objects WHERE network = ?')
      .all(network) as { data_json: string }[];
    const map = new Map<string, NebulaObject>();
    for (const row of rows) {
      const obj = JSON.parse(row.data_json) as NebulaObject;
      map.set(obj.objectId, obj);
    }
    return map;
  }

  public savePackage(network: NetworkId, pkg: MovePackage) {
    this.db
      .prepare(
        'INSERT OR REPLACE INTO packages (network, package_id, published_at, data_json) VALUES (?, ?, ?, ?)'
      )
      .run(network, pkg.packageId, pkg.publishedAt, JSON.stringify(pkg));
  }

  public loadPackages(network: NetworkId): Map<string, MovePackage> {
    const rows = this.db
      .prepare('SELECT data_json FROM packages WHERE network = ?')
      .all(network) as { data_json: string }[];
    const map = new Map<string, MovePackage>();
    for (const row of rows) {
      const pkg = JSON.parse(row.data_json) as MovePackage;
      map.set(pkg.packageId, pkg);
    }
    return map;
  }

  public saveTransaction(network: NetworkId, tx: NebulaTransaction) {
    this.db
      .prepare(
        `INSERT OR REPLACE INTO transactions (network, digest, checkpoint, timestamp, sender, data_json)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(network, tx.digest, tx.checkpoint, tx.timestamp, tx.sender, JSON.stringify(tx));
  }

  public loadTransactions(network: NetworkId, limit = 150): NebulaTransaction[] {
    const rows = this.db
      .prepare('SELECT data_json FROM transactions WHERE network = ? ORDER BY timestamp DESC LIMIT ?')
      .all(network, limit) as { data_json: string }[];
    return rows.map((r) => JSON.parse(r.data_json) as NebulaTransaction);
  }

  public saveCheckpoint(network: NetworkId, cp: Checkpoint) {
    this.db
      .prepare('INSERT OR REPLACE INTO checkpoints (network, sequence_number, data_json) VALUES (?, ?, ?)')
      .run(network, cp.sequenceNumber, JSON.stringify(cp));
    // Prune older checkpoints beyond the latest 120 to keep disk compact
    this.db
      .prepare(
        `DELETE FROM checkpoints WHERE network = ? AND sequence_number NOT IN (
           SELECT sequence_number FROM checkpoints WHERE network = ? ORDER BY sequence_number DESC LIMIT 120
         )`
      )
      .run(network, network);
  }

  public loadCheckpoints(network: NetworkId, limit = 60): Checkpoint[] {
    const rows = this.db
      .prepare('SELECT data_json FROM checkpoints WHERE network = ? ORDER BY sequence_number DESC LIMIT ?')
      .all(network, limit) as { data_json: string }[];
    return rows.map((r) => JSON.parse(r.data_json) as Checkpoint);
  }

  public saveValidators(network: NetworkId, validators: ValidatorInfo[]) {
    this.db.exec('BEGIN');
    try {
      this.db.prepare('DELETE FROM validators WHERE network = ?').run(network);
      const stmt = this.db.prepare(
        'INSERT INTO validators (network, address, data_json) VALUES (?, ?, ?)'
      );
      for (const v of validators) {
        stmt.run(network, v.address, JSON.stringify(v));
      }
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  public loadValidators(network: NetworkId): ValidatorInfo[] {
    const rows = this.db
      .prepare('SELECT data_json FROM validators WHERE network = ?')
      .all(network) as { data_json: string }[];
    return rows.map((r) => JSON.parse(r.data_json) as ValidatorInfo);
  }

  public saveWallet(account: WalletAccount, privateKeyPem: string | null) {
    this.db
      .prepare(
        `INSERT OR REPLACE INTO wallets (address, label, public_key_hex, key_scheme, created_at, private_key_pem)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(
        account.address,
        account.label,
        account.publicKeyHex,
        account.keyScheme,
        account.createdAt,
        privateKeyPem
      );
  }

  public loadWallets(): PersistedWalletRow[] {
    const rows = this.db
      .prepare('SELECT * FROM wallets ORDER BY created_at ASC')
      .all() as Record<string, unknown>[];
    return rows.map((r) => ({
      account: {
        address: String(r.address),
        label: String(r.label),
        publicKeyHex: String(r.public_key_hex),
        keyScheme: 'Ed25519',
        createdAt: Number(r.created_at),
      },
      privateKeyPem: r.private_key_pem ? String(r.private_key_pem) : null,
    }));
  }

  public saveAdminCredential(cred: AdminCredentialRow) {
    this.db
      .prepare('INSERT OR REPLACE INTO admin_credentials (id, salt_hex, hash_hex) VALUES (1, ?, ?)')
      .run(cred.saltHex, cred.hashHex);
  }

  public loadAdminCredential(): AdminCredentialRow | null {
    const row = this.db
      .prepare('SELECT salt_hex, hash_hex FROM admin_credentials WHERE id = 1')
      .get() as { salt_hex: string; hash_hex: string } | undefined;
    if (!row) return null;
    return { saltHex: row.salt_hex, hashHex: row.hash_hex };
  }

  public savePeer(network: NetworkId, peer: LightPeerNode) {
    this.db
      .prepare(
        `INSERT OR REPLACE INTO peers (network, peer_id, last_seen_at, data_json)
         VALUES (?, ?, ?, ?)`
      )
      .run(network, peer.peerId, peer.lastSeenAt, JSON.stringify(peer));
  }

  public loadPeers(network: NetworkId): LightPeerNode[] {
    const rows = this.db
      .prepare('SELECT data_json FROM peers WHERE network = ? ORDER BY last_seen_at DESC LIMIT 50')
      .all(network) as { data_json: string }[];
    return rows.map((r) => JSON.parse(r.data_json) as LightPeerNode);
  }
}

export const ledgerDb = new LedgerDatabase();
