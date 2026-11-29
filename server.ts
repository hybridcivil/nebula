import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { NetworkId, PtbCommand } from './src/shared/nebulaTypes.ts';
import { MOVE_TEMPLATES, compileMoveSource } from './server/moveEngine.ts';
import { nebulaEngine } from './server/nebulaEngine.ts';
import {
  claimAdminPasscode,
  extractBearerToken,
  getAdminAuthStatus,
  loginAdmin,
  requireAdminAuth,
  revokeAdminToken,
} from './server/adminAuth.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const VALID_NETWORKS = new Set<NetworkId>(['mainnet', 'testnet', 'devnet']);

function parseNetwork(raw: string): NetworkId | null {
  if (VALID_NETWORKS.has(raw as NetworkId)) {
    return raw as NetworkId;
  }
  return null;
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '2mb' }));

  // Advance DAG consensus rounds & checkpoints on a steady cadence
  setInterval(() => {
    nebulaEngine.advanceHeartbeat();
  }, 4500);

  // Wallet & Keystore routes
  app.get('/api/wallets', (_req, res) => {
    res.json(nebulaEngine.getWallets());
  });

  app.post('/api/wallets', requireAdminAuth, (req, res) => {
    try {
      const label = typeof req.body?.label === 'string' ? req.body.label : '';
      const account = nebulaEngine.createWallet(label);
      res.status(201).json(account);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to create wallet.' });
    }
  });

  app.post('/api/wallets/register-browser', (req, res) => {
    try {
      const label = typeof req.body?.label === 'string' ? req.body.label : '';
      const publicKeyHex = typeof req.body?.publicKeyHex === 'string' ? req.body.publicKeyHex : '';
      const account = nebulaEngine.registerBrowserWallet(label, publicKeyHex);
      res.status(201).json(account);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to register browser wallet.' });
    }
  });

  app.post('/api/wallets/active', requireAdminAuth, (req, res) => {
    try {
      const address = typeof req.body?.address === 'string' ? req.body.address : '';
      const account = nebulaEngine.setActiveWallet(address);
      res.json(account);
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : 'Wallet not found.' });
    }
  });

  // Move templates & compiler
  app.get('/api/templates', (_req, res) => {
    res.json(MOVE_TEMPLATES);
  });

  app.post('/api/move/compile', (req, res) => {
    const sourceCode = typeof req.body?.sourceCode === 'string' ? req.body.sourceCode : '';
    const result = compileMoveSource(sourceCode);
    res.json(result);
  });

  // Network-scoped explorer & execution APIs
  app.get('/api/:network/overview', (req, res) => {
    const network = parseNetwork(req.params.network);
    if (!network) return res.status(400).json({ error: 'Invalid network identifier.' });

    res.json({
      metrics: nebulaEngine.getMetrics(network),
      checkpoints: nebulaEngine.getCheckpoints(network, 15),
      transactions: nebulaEngine.getTransactions(network, 20),
      validators: nebulaEngine.getValidators(network),
      packages: nebulaEngine.getPackages(network),
    });
  });

  app.get('/api/:network/transactions', (req, res) => {
    const network = parseNetwork(req.params.network);
    if (!network) return res.status(400).json({ error: 'Invalid network identifier.' });
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 40));
    res.json(nebulaEngine.getTransactions(network, limit));
  });

  app.get('/api/:network/checkpoints', (req, res) => {
    const network = parseNetwork(req.params.network);
    if (!network) return res.status(400).json({ error: 'Invalid network identifier.' });
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 25));
    res.json(nebulaEngine.getCheckpoints(network, limit));
  });

  app.get('/api/:network/objects', (req, res) => {
    const network = parseNetwork(req.params.network);
    if (!network) return res.status(400).json({ error: 'Invalid network identifier.' });
    const owner = typeof req.query.owner === 'string' ? req.query.owner : undefined;
    const type = typeof req.query.type === 'string' ? req.query.type : undefined;
    res.json(nebulaEngine.getObjects(network, { owner, type }));
  });

  app.get('/api/:network/packages', (req, res) => {
    const network = parseNetwork(req.params.network);
    if (!network) return res.status(400).json({ error: 'Invalid network identifier.' });
    res.json(nebulaEngine.getPackages(network));
  });

  app.get('/api/:network/validators', (req, res) => {
    const network = parseNetwork(req.params.network);
    if (!network) return res.status(400).json({ error: 'Invalid network identifier.' });
    res.json(nebulaEngine.getValidators(network));
  });

  app.get('/api/:network/address/:address', (req, res) => {
    const network = parseNetwork(req.params.network);
    if (!network) return res.status(400).json({ error: 'Invalid network identifier.' });
    res.json(nebulaEngine.getAddressSummary(network, req.params.address));
  });

  app.get('/api/:network/search', (req, res) => {
    const network = parseNetwork(req.params.network);
    if (!network) return res.status(400).json({ error: 'Invalid network identifier.' });
    const q = typeof req.query.q === 'string' ? req.query.q : '';
    res.json(nebulaEngine.search(network, q));
  });

  app.get('/api/:network/entity/:kind/:id', (req, res) => {
    const network = parseNetwork(req.params.network);
    if (!network) return res.status(400).json({ error: 'Invalid network identifier.' });
    const detail = nebulaEngine.getEntityDetail(network, req.params.kind, req.params.id);
    if (!detail) return res.status(404).json({ error: 'Entity not found on this network.' });
    res.json(detail);
  });

  app.get('/api/:network/light-sync', (req, res) => {
    const network = parseNetwork(req.params.network);
    if (!network) return res.status(400).json({ error: 'Invalid network identifier.' });
    res.json(nebulaEngine.getLightSyncBundle(network));
  });

  app.post('/api/:network/peers/heartbeat', (req, res) => {
    const network = parseNetwork(req.params.network);
    if (!network) return res.status(400).json({ error: 'Invalid network identifier.' });
    try {
      const peers = nebulaEngine.registerPeerHeartbeat(network, {
        peerId: typeof req.body?.peerId === 'string' ? req.body.peerId : '',
        label: typeof req.body?.label === 'string' ? req.body.label : '',
        publicKeyHex: typeof req.body?.publicKeyHex === 'string' ? req.body.publicKeyHex : '',
        deviceType: req.body?.deviceType === 'mobile' ? 'mobile' : 'desktop',
        verifiedCheckpoint: Number(req.body?.verifiedCheckpoint || 0),
        verifiedDigest: typeof req.body?.verifiedDigest === 'string' ? req.body.verifiedDigest : '',
        verifiedQuorumBps: Number(req.body?.verifiedQuorumBps || 0),
        timestamp: Number(req.body?.timestamp || 0),
        signatureHex: typeof req.body?.signatureHex === 'string' ? req.body.signatureHex : '',
      });
      res.json({ peers });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Peer attestation failed.';
      res.status(msg.includes('signature') ? 401 : 400).json({ error: msg });
    }
  });

  app.post('/api/:network/faucet', (req, res) => {
    const network = parseNetwork(req.params.network);
    if (!network) return res.status(400).json({ error: 'Invalid network identifier.' });
    try {
      const address = typeof req.body?.address === 'string' ? req.body.address.trim() : '';
      const amountNeb = Math.min(100, Math.max(1, Number(req.body?.amountNeb) || 10));
      const tx = nebulaEngine.mintFaucet(network, address, amountNeb);
      res.status(201).json(tx);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Faucet mint failed.' });
    }
  });

  app.post('/api/:network/ptb', (req, res) => {
    const network = parseNetwork(req.params.network);
    if (!network) return res.status(400).json({ error: 'Invalid network identifier.' });
    try {
      const sender = typeof req.body?.sender === 'string' ? req.body.sender.trim() : '';
      const commands = Array.isArray(req.body?.commands) ? (req.body.commands as PtbCommand[]) : [];
      const gasBudget = Number(req.body?.gasBudget) || 50_000_000;
      const clientSignatureHex =
        typeof req.body?.clientSignatureHex === 'string' ? req.body.clientSignatureHex : undefined;
      const publicKeyHex =
        typeof req.body?.publicKeyHex === 'string' ? req.body.publicKeyHex : undefined;
      const signedPayload =
        typeof req.body?.signedPayload === 'string' ? req.body.signedPayload : undefined;

      if (!sender.startsWith('0x')) {
        return res.status(400).json({ error: 'Valid sender address required.' });
      }
      const tx = nebulaEngine.executePtb(network, sender, commands, gasBudget, {
        clientSignatureHex,
        publicKeyHex,
        signedPayload,
      });
      res.status(tx.status === 'success' ? 201 : 422).json(tx);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'PTB execution failed.';
      const code = msg.includes('signature') ? 401 : 400;
      res.status(code).json({ error: msg });
    }
  });

  // Standard JSON-RPC 2.0 Node Endpoint (for external dApps, SDKs, and indexers)
  const handleJsonRpc = (req: express.Request, res: express.Response) => {
    const netParam = typeof req.params.network === 'string' ? req.params.network : 'testnet';
    const network = parseNetwork(netParam);
    if (!network) {
      return res.status(400).json({ jsonrpc: '2.0', id: req.body?.id ?? null, error: { code: -32602, message: 'Invalid network' } });
    }
    const id = req.body?.id ?? 1;
    const method = typeof req.body?.method === 'string' ? req.body.method : '';
    const params = Array.isArray(req.body?.params) ? req.body.params : [];

    try {
      let result: unknown;
      switch (method) {
        case 'nebula_getChainIdentifier':
          result = nebulaEngine.getMetrics(network).chainId;
          break;
        case 'nebula_getLatestCheckpointSequenceNumber':
          result = String(nebulaEngine.getMetrics(network).checkpointHeight);
          break;
        case 'nebula_getCheckpoint':
          result = nebulaEngine.getEntityDetail(network, 'checkpoint', String(params[0] ?? ''));
          break;
        case 'nebula_getObject':
          result = nebulaEngine.getEntityDetail(network, 'object', String(params[0] ?? ''));
          break;
        case 'nebula_getBalance': {
          const summary = nebulaEngine.getAddressSummary(network, String(params[0] ?? ''));
          result = {
            coinType: '0x2::neb::NEB',
            coinObjectCount: summary.coinCount,
            totalBalance: String(summary.totalBalanceMist),
          };
          break;
        }
        case 'nebula_getAllCoins': {
          const summary = nebulaEngine.getAddressSummary(network, String(params[0] ?? ''));
          result = summary.ownedObjects.filter((o) => o.type.includes('::coin::Coin'));
          break;
        }
        case 'nebula_getTransactionBlock':
          result = nebulaEngine.getEntityDetail(network, 'transaction', String(params[0] ?? ''));
          break;
        case 'nebula_getValidators':
          result = nebulaEngine.getValidators(network);
          break;
        case 'nebula_executeTransactionBlock': {
          const payload = (params[0] || {}) as Record<string, unknown>;
          const sender = String(payload.sender || '');
          const commands = Array.isArray(payload.commands) ? (payload.commands as PtbCommand[]) : [];
          result = nebulaEngine.executePtb(network, sender, commands, Number(payload.gasBudget) || 50_000_000, {
            clientSignatureHex: typeof payload.clientSignatureHex === 'string' ? payload.clientSignatureHex : undefined,
            publicKeyHex: typeof payload.publicKeyHex === 'string' ? payload.publicKeyHex : undefined,
            signedPayload: typeof payload.signedPayload === 'string' ? payload.signedPayload : undefined,
          });
          break;
        }
        default:
          return res.status(404).json({
            jsonrpc: '2.0',
            id,
            error: { code: -32601, message: `Method not found: ${method}` },
          });
      }
      return res.json({ jsonrpc: '2.0', id, result });
    } catch (err) {
      return res.status(400).json({
        jsonrpc: '2.0',
        id,
        error: { code: -32000, message: err instanceof Error ? err.message : 'RPC error' },
      });
    }
  };

  app.post('/rpc', handleJsonRpc);
  app.post('/rpc/:network', handleJsonRpc);

  // Admin Authentication & Protocol Governance Routes
  app.get('/api/admin/status', (req, res) => {
    const token = extractBearerToken(req);
    res.json(getAdminAuthStatus(token));
  });

  app.post('/api/admin/claim', (req, res) => {
    try {
      const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode : '';
      const token = claimAdminPasscode(passcode);
      res.status(201).json({ token, status: getAdminAuthStatus(token) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to claim admin passcode.' });
    }
  });

  app.post('/api/admin/login', (req, res) => {
    try {
      const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode : '';
      const token = loginAdmin(passcode);
      res.json({ token, status: getAdminAuthStatus(token) });
    } catch (err) {
      res.status(401).json({ error: err instanceof Error ? err.message : 'Invalid admin passcode.' });
    }
  });

  app.post('/api/admin/logout', (req, res) => {
    const token = extractBearerToken(req);
    if (token) revokeAdminToken(token);
    res.json({ ok: true });
  });

  app.get('/api/admin/:network/snapshot', requireAdminAuth, (req, res) => {
    const network = parseNetwork(req.params.network);
    if (!network) return res.status(400).json({ error: 'Invalid network identifier.' });
    res.json(nebulaEngine.getAdminSnapshot(network));
  });

  app.post('/api/admin/:network/advance-epoch', requireAdminAuth, (req, res) => {
    const network = parseNetwork(req.params.network);
    if (!network) return res.status(400).json({ error: 'Invalid network identifier.' });
    res.json(nebulaEngine.advanceEpoch(network));
  });

  app.post('/api/admin/:network/gas-price', requireAdminAuth, (req, res) => {
    const network = parseNetwork(req.params.network);
    if (!network) return res.status(400).json({ error: 'Invalid network identifier.' });
    const gasPriceMist = Number(req.body?.gasPriceMist);
    if (!Number.isFinite(gasPriceMist) || gasPriceMist < 100) {
      return res.status(400).json({ error: 'Gas price must be at least 100 MIST.' });
    }
    res.json(nebulaEngine.setReferenceGasPrice(network, gasPriceMist));
  });

  app.post('/api/admin/:network/safe-mode', requireAdminAuth, (req, res) => {
    const network = parseNetwork(req.params.network);
    if (!network) return res.status(400).json({ error: 'Invalid network identifier.' });
    res.json(nebulaEngine.toggleSafeMode(network, Boolean(req.body?.enabled)));
  });

  app.post('/api/admin/:network/faucet-toggle', requireAdminAuth, (req, res) => {
    const network = parseNetwork(req.params.network);
    if (!network) return res.status(400).json({ error: 'Invalid network identifier.' });
    try {
      res.json(nebulaEngine.toggleFaucet(network, Boolean(req.body?.enabled)));
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to toggle faucet.' });
    }
  });

  app.post('/api/admin/:network/validators', requireAdminAuth, (req, res) => {
    const network = parseNetwork(req.params.network);
    if (!network) return res.status(400).json({ error: 'Invalid network identifier.' });
    try {
      const snapshot = nebulaEngine.addValidator(network, {
        name: typeof req.body?.name === 'string' ? req.body.name : '',
        commissionRate: Number(req.body?.commissionRate ?? 3),
        stakingPoolNeb: Number(req.body?.stakingPoolNeb ?? 1_000_000),
        gasPriceQuote: Number(req.body?.gasPriceQuote ?? 750),
      });
      res.status(201).json(snapshot);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to add validator.' });
    }
  });

  app.post('/api/admin/:network/validators/status', requireAdminAuth, (req, res) => {
    const network = parseNetwork(req.params.network);
    if (!network) return res.status(400).json({ error: 'Invalid network identifier.' });
    try {
      const address = typeof req.body?.address === 'string' ? req.body.address : '';
      const status = req.body?.status === 'Pending' ? 'Pending' : 'Active';
      res.json(nebulaEngine.setValidatorStatus(network, address, status));
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to update validator.' });
    }
  });

  app.post('/api/admin/:network/supply/mint', requireAdminAuth, (req, res) => {
    const network = parseNetwork(req.params.network);
    if (!network) return res.status(400).json({ error: 'Invalid network identifier.' });
    try {
      const recipient = typeof req.body?.recipient === 'string' ? req.body.recipient : '';
      const amountNeb = Number(req.body?.amountNeb);
      res.status(201).json(nebulaEngine.mintNativeSupply(network, recipient, amountNeb));
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to mint NEB supply.' });
    }
  });

  app.post('/api/admin/:network/supply/burn', requireAdminAuth, (req, res) => {
    const network = parseNetwork(req.params.network);
    if (!network) return res.status(400).json({ error: 'Invalid network identifier.' });
    try {
      const amountNeb = Number(req.body?.amountNeb);
      res.json(nebulaEngine.burnTreasurySupply(network, amountNeb));
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to burn NEB supply.' });
    }
  });

  app.post('/api/admin/:network/supply/max', requireAdminAuth, (req, res) => {
    const network = parseNetwork(req.params.network);
    if (!network) return res.status(400).json({ error: 'Invalid network identifier.' });
    try {
      const maxSupplyNeb = Number(req.body?.maxSupplyNeb);
      res.json(nebulaEngine.setMaxSupply(network, maxSupplyNeb));
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to update max supply.' });
    }
  });

  app.post('/api/admin/devnet/reset', requireAdminAuth, (_req, res) => {
    res.json(nebulaEngine.resetDevnet());
  });

  const httpServer = http.createServer(app);

  // Serve Vite dev middlewares in development, or static dist/ in production
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        ws: { server: httpServer },
        hmr: process.env.DISABLE_HMR === 'true' ? false : { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexHtml = path.join(distDir, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Build output not found. Run npm run build.');
      }
    });
  }

  const PORT = 3000;
  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Nebula node & explorer listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();
