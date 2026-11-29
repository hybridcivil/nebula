import crypto from 'node:crypto';
import type {
  MoveCompileResult,
  MoveFunctionDef,
  MoveFunctionParam,
  MoveModuleAbi,
  MoveStructDef,
  MoveStructField,
  MoveTemplate,
} from '../src/shared/nebulaTypes.ts';

export const MOVE_TEMPLATES: MoveTemplate[] = [
  {
    id: 'hero-forge',
    name: 'Hero Forge NFT',
    category: 'Gaming & Objects',
    description: 'Mintable, upgradeable Hero NFTs with a shared Forge registry and on-chain level progression.',
    sourceCode: `module hero_forge::hero {
    use nebula::object::{Self, UID};
    use nebula::transfer;
    use nebula::tx_context::{Self, TxContext};
    use nebula::event;
    use std::string::{Self, String};

    const ENotEnoughPower: u64 = 1;

    struct ForgeRegistry has key {
        id: UID,
        total_minted: u64,
        fee_mist: u64
    }

    struct Hero has key, store {
        id: UID,
        name: String,
        class_name: String,
        level: u64,
        power: u64
    }

    struct HeroMinted has copy, drop {
        hero_id: address,
        owner: address,
        name: String
    }

    public entry fun init_forge(fee_mist: u64, ctx: &mut TxContext) {
        let registry = ForgeRegistry {
            id: object::new(ctx),
            total_minted: 0,
            fee_mist: fee_mist
        };
        transfer::share_object(registry);
    }

    public entry fun mint_hero(
        registry: &mut ForgeRegistry,
        name: String,
        class_name: String,
        ctx: &mut TxContext
    ) {
        registry.total_minted = registry.total_minted + 1;
        let hero = Hero {
            id: object::new(ctx),
            name: name,
            class_name: class_name,
            level: 1,
            power: 120
        };
        event::emit(HeroMinted {
            hero_id: object::uid_to_address(&hero.id),
            owner: tx_context::sender(ctx),
            name: hero.name
        });
        transfer::public_transfer(hero, tx_context::sender(ctx));
    }

    public entry fun train_hero(hero: &mut Hero, boost: u64) {
        assert!(boost > 0, ENotEnoughPower);
        hero.level = hero.level + 1;
        hero.power = hero.power + boost;
    }
}`,
  },
  {
    id: 'managed-token',
    name: 'Managed Coin (NEB-20)',
    category: 'Tokens & Assets',
    description: 'Fungible token standard with TreasuryCap enforcing max_supply, current_supply, mint, and burn accounting.',
    sourceCode: `module nebula_token::managed {
    use nebula::object::{Self, UID};
    use nebula::transfer;
    use nebula::tx_context::{Self, TxContext};
    use nebula::event;
    use std::string::{Self, String};

    const EExceedsCap: u64 = 101;
    const EInsufficientBalance: u64 = 102;

    struct TreasuryCap has key, store {
        id: UID,
        symbol: String,
        max_supply: u64,
        current_supply: u64,
        total_minted: u64,
        total_burned: u64
    }

    struct TokenBalance has key, store {
        id: UID,
        symbol: String,
        amount: u64
    }

    struct Minted has copy, drop {
        symbol: String,
        amount: u64,
        recipient: address
    }

    struct Burned has copy, drop {
        symbol: String,
        amount: u64,
        sender: address
    }

    public entry fun create_currency(
        symbol: String,
        max_supply: u64,
        ctx: &mut TxContext
    ) {
        let cap = TreasuryCap {
            id: object::new(ctx),
            symbol: symbol,
            max_supply: max_supply,
            current_supply: 0,
            total_minted: 0,
            total_burned: 0
        };
        transfer::public_transfer(cap, tx_context::sender(ctx));
    }

    public entry fun mint(
        cap: &mut TreasuryCap,
        amount: u64,
        recipient: address,
        ctx: &mut TxContext
    ) {
        assert!(amount > 0, EExceedsCap);
        assert!(cap.current_supply + amount <= cap.max_supply, EExceedsCap);
        cap.current_supply = cap.current_supply + amount;
        cap.total_minted = cap.total_minted + amount;
        let coin = TokenBalance {
            id: object::new(ctx),
            symbol: cap.symbol,
            amount: amount
        };
        event::emit(Minted {
            symbol: cap.symbol,
            amount: amount,
            recipient: recipient
        });
        transfer::public_transfer(coin, recipient);
    }

    public entry fun burn(
        cap: &mut TreasuryCap,
        coin: &mut TokenBalance,
        amount: u64,
        ctx: &mut TxContext
    ) {
        assert!(amount > 0, EInsufficientBalance);
        assert!(coin.amount >= amount, EInsufficientBalance);
        assert!(cap.current_supply >= amount, EInsufficientBalance);
        coin.amount = coin.amount - amount;
        cap.current_supply = cap.current_supply - amount;
        cap.total_burned = cap.total_burned + amount;
        event::emit(Burned {
            symbol: cap.symbol,
            amount: amount,
            sender: tx_context::sender(ctx)
        });
    }
}`,
  },
  {
    id: 'amm-pool',
    name: 'Constant Product AMM',
    category: 'DeFi & Liquidity',
    description: 'Shared-object decentralized exchange pool implementing x * y = k swaps via Nebula DAG consensus.',
    sourceCode: `module nebula_dex::amm_pool {
    use nebula::object::{Self, UID};
    use nebula::transfer;
    use nebula::tx_context::{Self, TxContext};
    use nebula::event;
    use std::string::{Self, String};

    const EInsufficientLiquidity: u64 = 201;

    struct LiquidityPool has key {
        id: UID,
        pair_name: String,
        reserve_a: u64,
        reserve_b: u64,
        lp_supply: u64,
        fee_bps: u64
    }

    struct LPToken has key, store {
        id: UID,
        pair_name: String,
        shares: u64
    }

    struct SwapExecuted has copy, drop {
        pool_pair: String,
        amount_in: u64,
        amount_out: u64
    }

    public entry fun create_pool(
        pair_name: String,
        initial_a: u64,
        initial_b: u64,
        ctx: &mut TxContext
    ) {
        assert!(initial_a > 0, EInsufficientLiquidity);
        let pool = LiquidityPool {
            id: object::new(ctx),
            pair_name: pair_name,
            reserve_a: initial_a,
            reserve_b: initial_b,
            lp_supply: initial_a,
            fee_bps: 30
        };
        let lp = LPToken {
            id: object::new(ctx),
            pair_name: pool.pair_name,
            shares: initial_a
        };
        transfer::share_object(pool);
        transfer::public_transfer(lp, tx_context::sender(ctx));
    }

    public entry fun swap_a_for_b(
        pool: &mut LiquidityPool,
        amount_in: u64,
        ctx: &mut TxContext
    ) {
        assert!(amount_in > 0, EInsufficientLiquidity);
        let out_amount = (pool.reserve_b * amount_in) / (pool.reserve_a + amount_in);
        pool.reserve_a = pool.reserve_a + amount_in;
        pool.reserve_b = pool.reserve_b - out_amount;
        event::emit(SwapExecuted {
            pool_pair: pool.pair_name,
            amount_in: amount_in,
            amount_out: out_amount
        });
    }
}`,
  },
  {
    id: 'dao-proposal',
    name: 'DAO Governance Registry',
    category: 'Governance',
    description: 'On-chain shared governance proposal registry with vote tallies and execution status.',
    sourceCode: `module nebula_gov::dao {
    use nebula::object::{Self, UID};
    use nebula::transfer;
    use nebula::tx_context::{Self, TxContext};
    use nebula::event;
    use std::string::{Self, String};

    const EProposalClosed: u64 = 301;

    struct Proposal has key {
        id: UID,
        title: String,
        yes_votes: u64,
        no_votes: u64,
        active: bool
    }

    struct VoteCast has copy, drop {
        voter: address,
        weight: u64,
        support: bool
    }

    public entry fun create_proposal(title: String, ctx: &mut TxContext) {
        let proposal = Proposal {
            id: object::new(ctx),
            title: title,
            yes_votes: 0,
            no_votes: 0,
            active: true
        };
        transfer::share_object(proposal);
    }

    public entry fun cast_vote(
        proposal: &mut Proposal,
        support: bool,
        weight: u64,
        ctx: &mut TxContext
    ) {
        assert!(proposal.active, EProposalClosed);
        if (support) {
            proposal.yes_votes = proposal.yes_votes + weight;
        } else {
            proposal.no_votes = proposal.no_votes + weight;
        };
        event::emit(VoteCast {
            voter: tx_context::sender(ctx),
            weight: weight,
            support: support
        });
    }
}`,
  },
];

function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, (match) => match.replace(/[^\n]/g, ' '))
    .replace(/\/\/.*$/gm, '');
}

function findMatchingBrace(text: string, openIndex: number): number {
  let depth = 0;
  for (let i = openIndex; i < text.length; i++) {
    if (text[i] === '{') depth++;
    else if (text[i] === '}') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function lineNumberAt(text: string, index: number): number {
  return text.slice(0, index).split('\n').length;
}

export function compileMoveSource(sourceCode: string): MoveCompileResult {
  const errors: { line: number; message: string }[] = [];
  const warnings: string[] = [];

  if (!sourceCode || !sourceCode.trim()) {
    return {
      success: false,
      errors: [{ line: 1, message: 'Move source cannot be empty.' }],
      warnings: [],
      modules: [],
      bytecodeHex: '',
      estimatedGas: 0,
    };
  }

  const clean = stripComments(sourceCode);

  // Check balanced braces and parentheses
  let braceDepth = 0;
  let parenDepth = 0;
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (ch === '{') braceDepth++;
    if (ch === '}') {
      braceDepth--;
      if (braceDepth < 0) {
        errors.push({ line: lineNumberAt(clean, i), message: 'Unexpected closing brace `}`.' });
        break;
      }
    }
    if (ch === '(') parenDepth++;
    if (ch === ')') {
      parenDepth--;
      if (parenDepth < 0) {
        errors.push({ line: lineNumberAt(clean, i), message: 'Unexpected closing parenthesis `)`.' });
        break;
      }
    }
  }
  if (braceDepth > 0) {
    errors.push({ line: clean.split('\n').length, message: 'Unclosed `{` block detected.' });
  }
  if (parenDepth > 0) {
    errors.push({ line: clean.split('\n').length, message: 'Unclosed `(` parameter list detected.' });
  }

  const moduleRegex = /module\s+([a-zA-Z0-9_]+)::([a-zA-Z0-9_]+)\s*\{/g;
  const modules: MoveModuleAbi[] = [];
  let modMatch: RegExpExecArray | null;

  while ((modMatch = moduleRegex.exec(clean)) !== null) {
    const modName = modMatch[2];
    const openBrace = clean.indexOf('{', modMatch.index);
    const closeBrace = findMatchingBrace(clean, openBrace);
    if (closeBrace === -1) {
      errors.push({
        line: lineNumberAt(clean, modMatch.index),
        message: `Module \`${modName}\` is missing a closing brace.`,
      });
      continue;
    }

    const body = clean.slice(openBrace + 1, closeBrace);
    const bodyBaseOffset = openBrace + 1;

    // Parse structs
    const structs: MoveStructDef[] = [];
    const structRegex = /(?:public\s+)?struct\s+([A-Z][a-zA-Z0-9_]*)\s*(?:has\s+([a-zA-Z0-9_,\s]+))?\s*\{/g;
    let stMatch: RegExpExecArray | null;
    while ((stMatch = structRegex.exec(body)) !== null) {
      const stName = stMatch[1];
      const abilitiesRaw = stMatch[2] || '';
      const abilities = abilitiesRaw
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);

      const stOpen = body.indexOf('{', stMatch.index);
      const stClose = findMatchingBrace(body, stOpen);
      if (stClose === -1) {
        errors.push({
          line: lineNumberAt(clean, bodyBaseOffset + stMatch.index),
          message: `Struct \`${stName}\` has an unclosed body.`,
        });
        continue;
      }

      const validAbilities = new Set(['key', 'store', 'copy', 'drop']);
      for (const ab of abilities) {
        if (!validAbilities.has(ab)) {
          errors.push({
            line: lineNumberAt(clean, bodyBaseOffset + stMatch.index),
            message: `Unknown Move ability \`${ab}\` on struct \`${stName}\`.`,
          });
        }
      }

      const fieldsText = body.slice(stOpen + 1, stClose);
      const fields: MoveStructField[] = fieldsText
        .split(',')
        .map((line) => line.trim())
        .filter(Boolean)
        .map((f) => {
          const colonIdx = f.indexOf(':');
          if (colonIdx === -1) {
            errors.push({
              line: lineNumberAt(clean, bodyBaseOffset + stOpen),
              message: `Malformed field \`${f}\` in struct \`${stName}\`. Expected \`name: Type\`.`,
            });
            return { name: f, type: 'unknown' };
          }
          return {
            name: f.slice(0, colonIdx).trim(),
            type: f.slice(colonIdx + 1).trim(),
          };
        });

      if (abilities.includes('key')) {
        const firstField = fields[0];
        if (!firstField || firstField.name !== 'id' || !firstField.type.includes('UID')) {
          errors.push({
            line: lineNumberAt(clean, bodyBaseOffset + stMatch.index),
            message: `Object struct \`${stName}\` with \`key\` ability must declare \`id: UID\` as its first field.`,
          });
        }
      }

      structs.push({ name: stName, abilities, fields });
    }

    // Parse functions
    const functions: MoveFunctionDef[] = [];
    const fnRegex = /(public(?:\s+entry)?|entry)\s+fun\s+([a-zA-Z0-9_]+)(?:<([^>]+)>)?\s*\(([^)]*)\)(?:\s*:\s*([^{]+))?\s*\{/g;
    let fnMatch: RegExpExecArray | null;
    while ((fnMatch = fnRegex.exec(body)) !== null) {
      const visRaw = fnMatch[1].replace(/\s+/g, ' ').trim() as 'public' | 'entry' | 'public entry';
      const fnName = fnMatch[2];
      const typeParams = fnMatch[3]
        ? fnMatch[3]
            .split(',')
            .map((t) => t.trim())
            .filter(Boolean)
        : [];
      const paramsRaw = fnMatch[4].trim();
      const returnType = fnMatch[5] ? fnMatch[5].trim() : undefined;

      const params: MoveFunctionParam[] = paramsRaw
        ? paramsRaw
            .split(',')
            .map((p) => p.trim())
            .filter(Boolean)
            .map((p) => {
              const colonIdx = p.indexOf(':');
              if (colonIdx === -1) {
                errors.push({
                  line: lineNumberAt(clean, bodyBaseOffset + fnMatch!.index),
                  message: `Malformed parameter \`${p}\` in function \`${fnName}\`.`,
                });
                return { name: p, type: 'unknown' };
              }
              const pName = p.slice(0, colonIdx).trim();
              const pType = p.slice(colonIdx + 1).trim();
              return {
                name: pName,
                type: pType,
                isTxContext: pType.includes('TxContext'),
              };
            })
        : [];

      const fnOpen = body.indexOf('{', fnMatch.index);
      const fnClose = findMatchingBrace(body, fnOpen);
      if (fnClose === -1) {
        errors.push({
          line: lineNumberAt(clean, bodyBaseOffset + fnMatch.index),
          message: `Function \`${fnName}\` is missing a closing brace.`,
        });
      }

      functions.push({
        name: fnName,
        visibility: visRaw,
        typeParams,
        params,
        returnType,
      });
    }

    if (functions.length === 0 && structs.length === 0) {
      warnings.push(`Module \`${modName}\` contains no structs or public/entry functions.`);
    }

    modules.push({ name: modName, structs, functions });
  }

  if (modules.length === 0 && errors.length === 0) {
    errors.push({
      line: 1,
      message: 'No valid Move module declaration found. Expected `module <package>::<module_name> { ... }`.',
    });
  }

  if (errors.length > 0) {
    return {
      success: false,
      errors,
      warnings,
      modules: [],
      bytecodeHex: '',
      estimatedGas: 0,
    };
  }

  // Deterministic Move bytecode envelope (0xa11ceb0b magic + SHA256 digest + ABI fingerprint)
  const abiDigest = crypto
    .createHash('sha256')
    .update(JSON.stringify(modules))
    .digest('hex');
  const bytecodeHex = `0xa11ceb0b0600${abiDigest}${Buffer.from(
    modules.map((m) => `${m.name}:${m.structs.length}:${m.functions.length}`).join('|')
  ).toString('hex')}`;

  const estimatedGas = 950_000 + modules.length * 420_000 + clean.length * 140;

  return {
    success: true,
    errors: [],
    warnings,
    modules,
    bytecodeHex,
    estimatedGas,
  };
}

export function extractFunctionBody(sourceCode: string, moduleName: string, fnName: string): string | null {
  const clean = stripComments(sourceCode);
  const modRegex = new RegExp(`module\\s+[a-zA-Z0-9_]+::${moduleName}\\s*\\{`);
  const modMatch = modRegex.exec(clean);
  if (!modMatch) return null;

  const modOpen = clean.indexOf('{', modMatch.index);
  const modClose = findMatchingBrace(clean, modOpen);
  if (modClose === -1) return null;

  const modBody = clean.slice(modOpen + 1, modClose);
  const fnRegex = new RegExp(`(?:public(?:\\s+entry)?|entry)\\s+fun\\s+${fnName}(?:<[^>]+>)?\\s*\\([^)]*\\)(?:\\s*:\\s*[^{]+)?\\s*\\{`);
  const fnMatch = fnRegex.exec(modBody);
  if (!fnMatch) return null;

  const fnOpen = modBody.indexOf('{', fnMatch.index);
  const fnClose = findMatchingBrace(modBody, fnOpen);
  if (fnClose === -1) return null;

  return modBody.slice(fnOpen + 1, fnClose);
}
