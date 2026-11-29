export type NetworkId = 'mainnet' | 'testnet' | 'devnet';

export type ObjectOwner =
  | { kind: 'AddressOwner'; address: string }
  | { kind: 'Shared'; initialSharedVersion: number }
  | { kind: 'Immutable' }
  | { kind: 'ObjectOwner'; objectId: string };

export interface NebulaObject {
  objectId: string;
  version: number;
  digest: string;
  type: string;
  owner: ObjectOwner;
  storageRebate: number;
  previousTransaction: string;
  fields: Record<string, unknown>;
  createdAt: number;
  updatedAt: number;
}

export interface MoveStructField {
  name: string;
  type: string;
}

export interface MoveStructDef {
  name: string;
  abilities: string[];
  fields: MoveStructField[];
}

export interface MoveFunctionParam {
  name: string;
  type: string;
  isTxContext?: boolean;
}

export interface MoveFunctionDef {
  name: string;
  visibility: 'public' | 'entry' | 'public entry';
  typeParams: string[];
  params: MoveFunctionParam[];
  returnType?: string;
}

export interface MoveModuleAbi {
  name: string;
  structs: MoveStructDef[];
  functions: MoveFunctionDef[];
}

export interface MovePackage {
  packageId: string;
  version: number;
  publisher: string;
  publishedAt: number;
  txDigest: string;
  upgradeCapId?: string;
  modules: MoveModuleAbi[];
  sourceCode: string;
  bytecodeHex: string;
}

export type PtbCommand =
  | { kind: 'SplitCoins'; coinObjectId: string; amounts: number[] }
  | { kind: 'MergeCoins'; destinationCoinId: string; sourceCoinIds: string[] }
  | { kind: 'TransferObjects'; objectIds: string[]; recipient: string }
  | {
      kind: 'MoveCall';
      packageId: string;
      module: string;
      function: string;
      typeArgs: string[];
      args: unknown[];
    }
  | { kind: 'Publish'; sourceCode: string };

export interface GasSummary {
  computationCost: number;
  storageCost: number;
  storageRebate: number;
  nonRefundableStorageFee: number;
  netGasUsed: number;
  gasPrice: number;
  gasBudget: number;
}

export interface NebulaEvent {
  id: string;
  packageId: string;
  module: string;
  type: string;
  sender: string;
  parsedJson: Record<string, unknown>;
}

export interface NebulaTransaction {
  digest: string;
  network: NetworkId;
  sender: string;
  checkpoint: number;
  epoch: number;
  timestamp: number;
  executionPath: 'FastPath' | 'Consensus';
  dagRound?: number;
  status: 'success' | 'failure';
  error?: string;
  kind: 'ProgrammableTransaction' | 'Genesis' | 'FaucetMint' | 'ConsensusCommitPrologue';
  commands: PtbCommand[];
  inputObjectIds: string[];
  createdObjectIds: string[];
  mutatedObjectIds: string[];
  deletedObjectIds: string[];
  events: NebulaEvent[];
  gas: GasSummary;
  signature: string;
}

export interface Checkpoint {
  sequenceNumber: number;
  digest: string;
  epoch: number;
  timestamp: number;
  networkTotalTransactions: number;
  previousDigest: string;
  transactions: string[];
  gasSummary: {
    computationCost: number;
    storageCost: number;
    storageRebate: number;
  };
}

export interface ValidatorInfo {
  address: string;
  name: string;
  description: string;
  votingPower: number;
  stakingPoolNeb: number;
  commissionRate: number;
  apy: number;
  gasPriceQuote: number;
  nextEpochStake: number;
  dagRoundsCommitted: number;
  status: 'Active' | 'Pending';
}

export interface WalletAccount {
  address: string;
  label: string;
  publicKeyHex: string;
  keyScheme: 'Ed25519';
  createdAt: number;
}

export interface NetworkMetrics {
  network: NetworkId;
  chainId: string;
  epoch: number;
  epochProgressPct: number;
  checkpointHeight: number;
  totalTransactions: number;
  totalObjects: number;
  totalPackages: number;
  activeValidators: number;
  referenceGasPrice: number;
  tps: number;
  totalSupplyNeb: number;
  totalStakedNeb: number;
  faucetAvailable: boolean;
}

export interface MoveCompileResult {
  success: boolean;
  errors: { line: number; message: string }[];
  warnings: string[];
  modules: MoveModuleAbi[];
  bytecodeHex: string;
  estimatedGas: number;
}

export interface MoveTemplate {
  id: string;
  name: string;
  category: string;
  description: string;
  sourceCode: string;
}

export interface SearchResult {
  kind: 'transaction' | 'object' | 'package' | 'address' | 'checkpoint';
  id: string;
  title: string;
  subtitle: string;
}
