import { Metadata } from 'next';
import { Footer } from '@/components/Footer';

export const metadata: Metadata = {
  title: 'SDK Documentation | SoroWill',
  description: 'Reference docs for @sorowill/sdk, the TypeScript SDK for trustless on-chain inheritance on Stellar Soroban',
};

const METHODS: { name: string; description: string; parameters: string; returns: string }[] = [
  { name: 'createWill', description: 'Locks a token balance and creates a new will', parameters: 'CreateWillParams', returns: 'Promise<{ willId, txHash }>' },
  { name: 'checkIn', description: 'Resets the check-in countdown', parameters: 'willId', returns: 'Promise<{ txHash, nextDeadline }>' },
  { name: 'triggerWill', description: 'Starts the grace period after a missed check-in', parameters: 'willId', returns: 'Promise<{ txHash }>' },
  { name: 'emergencyCheckIn', description: 'Cancels an in-progress trigger during the grace period', parameters: 'willId', returns: 'Promise<{ txHash, nextDeadline }>' },
  { name: 'releaseInheritance', description: 'Distributes the balance to beneficiaries after the grace period expires', parameters: 'willId', returns: 'Promise<{ txHash }>' },
  { name: 'cancelWill', description: 'Withdraws the full balance and closes the will', parameters: 'willId', returns: 'Promise<{ txHash, refundAmount }>' },
  { name: 'updateBeneficiaries', description: 'Replaces the beneficiary list before the will is triggered', parameters: 'UpdateBeneficiariesParams', returns: 'Promise<{ txHash }>' },
  { name: 'topUp', description: 'Adds more of the token to an existing will', parameters: 'willId, amount', returns: 'Promise<{ txHash }>' },
  { name: 'getWill', description: 'Reads the full state of a will (no wallet required)', parameters: 'willId', returns: 'Promise<Will>' },
  { name: 'getWillsByOwner', description: 'Lists every will owned by an address (no wallet required)', parameters: 'owner', returns: 'Promise<Will[]>' },
  { name: 'getWillsByBeneficiary', description: 'Lists every will an address is named in (no wallet required)', parameters: 'beneficiary', returns: 'Promise<Will[]>' },
  { name: 'guardianTrigger', description: 'Casts a guardian vote; 2 of 3 forces an early release', parameters: 'willId', returns: 'Promise<{ txHash }>' },
];

const UTILITIES: { name: string; description: string }[] = [
  { name: 'formatUSDC(stroops)', description: 'Formats base units as a human-readable decimal string, e.g. "1,234.50"' },
  { name: 'toStroops(usdc)', description: 'Parses a decimal USDC string into base units as a bigint' },
  { name: 'getTimeUntilCheckin(will)', description: 'Seconds until the next check-in deadline (negative if overdue)' },
  { name: 'isCheckinDue(will)', description: 'Whether the check-in deadline has already passed' },
  { name: 'calculateShares(balance, beneficiaries)', description: 'Splits a balance across beneficiaries, mirroring on-chain rounding' },
  { name: 'formatDeadline(date)', description: 'Formats a Date as a human-readable string' },
  { name: 'validateBeneficiaries(beneficiaries)', description: 'Checks that percentages are well-formed and sum to 100' },
];

export default function SdkDocsPage() {
  return (
    <div className="space-y-8 pb-16">
      <section className="space-y-4">
        <h1 className="text-3xl font-bold text-will-light">SDK Documentation</h1>
        <p className="text-sm text-will-light/60">
          Reference for <code>@sorowill/sdk</code>, the TypeScript SDK this app uses for every contract
          interaction and Freighter wallet integration.
        </p>
      </section>

      <section className="prose prose-invert max-w-none space-y-6 text-will-light/80">
        <div className="rounded-lg border border-white/10 bg-white/5 p-6">
          <p className="font-semibold text-will-light">Installation</p>
          <pre className="mt-2 overflow-x-auto rounded-md bg-black/40 p-4 text-sm">
            <code>npm install @sorowill/sdk</code>
          </pre>
        </div>

        <div className="space-y-4">
          <h2 className="text-xl font-semibold text-will-light">Quick Start</h2>
          <pre className="overflow-x-auto rounded-md bg-black/40 p-4 text-sm">
            <code>{`import { SoroWillClient, connectWallet, toStroops } from '@sorowill/sdk';

// Connect the user's Freighter wallet.
const wallet = await connectWallet();

// Point the client at the deployed SoroWill contract on testnet.
const client = new SoroWillClient({
  network: 'testnet',
  contractId: 'CA3D5KRYM6CB7OWQ6TWYRR3Z4T7GNZLKERYNZGGA5SOAOPIFY6YQGAXE',
});

// Create a will locking 1,000 USDC, split 60/40 between two beneficiaries,
// with a 90-day check-in period and a 7-day grace period.
const { willId, txHash } = await client.createWill({
  token: 'CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA',
  amount: toStroops('1000').toString(),
  beneficiaries: [
    { address: 'GBEN...AAAA', percentage: 60 },
    { address: 'GBEN...BBBB', percentage: 40 },
  ],
  checkinPeriodDays: 90,
  gracePeriodDays: 7,
  guardians: [],
});

// Check in periodically to reset the countdown and prove you're still active.
const { nextDeadline } = await client.checkIn(willId);

// Read a will's full state at any time — no wallet required.
const will = await client.getWill(willId);`}</code>
          </pre>
        </div>

        <div className="space-y-4">
          <h2 className="text-xl font-semibold text-will-light">API Reference</h2>
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-sm">
              <thead>
                <tr className="border-b border-white/10 text-left text-will-light">
                  <th className="py-2 pr-4">Method</th>
                  <th className="py-2 pr-4">Description</th>
                  <th className="py-2 pr-4">Parameters</th>
                  <th className="py-2">Returns</th>
                </tr>
              </thead>
              <tbody>
                {METHODS.map((method) => (
                  <tr key={method.name} className="border-b border-white/5">
                    <td className="py-2 pr-4 font-mono text-will-light">{method.name}</td>
                    <td className="py-2 pr-4">{method.description}</td>
                    <td className="py-2 pr-4 font-mono">{method.parameters}</td>
                    <td className="py-2 font-mono">{method.returns}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="space-y-4">
          <h2 className="text-xl font-semibold text-will-light">Utilities</h2>
          <ul className="list-inside space-y-2 pl-4">
            {UTILITIES.map((utility) => (
              <li key={utility.name}>
                • <code className="text-will-light">{utility.name}</code> — {utility.description}
              </li>
            ))}
          </ul>
        </div>

        <div className="space-y-4">
          <h2 className="text-xl font-semibold text-will-light">Wallet Helpers</h2>
          <p>
            <code>isFreighterInstalled()</code>, <code>connectWallet()</code>, <code>getPublicKey()</code>, and{' '}
            <code>signTransaction()</code> wrap the{' '}
            <a href="https://www.freighter.app/" className="underline" target="_blank" rel="noreferrer">
              Freighter
            </a>{' '}
            browser extension API used internally by <code>SoroWillClient</code> for all state-changing calls.
          </p>
        </div>

        <div className="rounded-lg border border-white/10 bg-white/5 p-6">
          <p className="text-sm font-semibold text-will-light">Source</p>
          <p className="mt-2 text-sm">
            <code>@sorowill/sdk</code> is published to npm under the <code>sorowill</code> org. See the{' '}
            <a
              href="https://github.com/SoroWill/sorowill-sdk"
              className="underline"
              target="_blank"
              rel="noreferrer"
            >
              sorowill-sdk repository
            </a>{' '}
            for source, local setup, and contribution guidelines.
          </p>
        </div>
      </section>

      <Footer />
    </div>
  );
}
