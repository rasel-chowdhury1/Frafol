/**
 * One-off fix: recalculate gear payment commission / netAmount.
 *
 * Bug: gear commission was calculated as  mainPrice − (price + vatAmount),
 * but for gear items `vatAmount` is the VAT PERCENT (e.g. 5) and the real
 * VAT money is `totalVatAmount`. So old gear payments over-stated Frafol's
 * commission and under-stated the seller's netAmount (by totalVatAmount − vatAmount
 * per item). This script recomputes, from the gear items:
 *   - payment.commission / payment.netAmount
 *   - every payment.serviceProviders[] entry (amount / commission / netAmount)
 *     and fills in the missing gearOrderId on legacy entries.
 * serviceProviderPaid / serviceProviderPaidAt flags are kept untouched.
 *
 * Usage (from project root):
 *   npx ts-node --transpile-only scripts/fix-gear-payment-vat.ts            # dry run, prints changes
 *   npx ts-node --transpile-only scripts/fix-gear-payment-vat.ts --apply    # writes to DB
 *
 * NOTE: values are recomputed from the gear item's CURRENT prices. If a seller
 * edited an item's price after it was bought, that payment is reported as
 * "amount mismatch" and skipped, so you can check it by hand.
 */
import mongoose from 'mongoose';
import config from '../src/app/config';
import { Payment } from '../src/app/modules/payment/payment.model';
import { GearOrder } from '../src/app/modules/gearOrder/gearOrder.model';
import { GearMarketplace } from '../src/app/modules/gearMarketplace/gearMarketplace.model';
import { calculateGearOrderPayout } from '../src/app/modules/payment/payment.utils';

const APPLY = process.argv.includes('--apply');
const round2 = (n: number) => Number(n.toFixed(2));
const same = (a: number, b: number) => Math.abs((a || 0) - (b || 0)) < 0.005;

async function run() {
  await mongoose.connect(config.database_url as string, { connectTimeoutMS: 10000 });
  console.log(`Connected. Mode: ${APPLY ? 'APPLY (writing)' : 'DRY RUN (no writes)'}\n`);

  const payments = await Payment.find({ paymentType: 'gear' }).lean();
  let changed = 0;
  let unchanged = 0;
  let skipped = 0;

  for (const p of payments as any[]) {
    const tag = `Payment ${p._id} (${p.paymentStatus}, ${new Date(p.createdAt).toISOString().slice(0, 10)})`;

    if ((p.couponDiscount || 0) > 0) {
      console.log(`SKIP ${tag}: has couponDiscount ${p.couponDiscount}, check by hand`);
      skipped++;
      continue;
    }

    const orders = await GearOrder.find({ _id: { $in: p.gearOrderIds || [] } }).lean();
    if (!orders.length || orders.length !== (p.gearOrderIds || []).length) {
      console.log(`SKIP ${tag}: gear orders missing (${orders.length}/${(p.gearOrderIds || []).length})`);
      skipped++;
      continue;
    }

    const items = await GearMarketplace.find({
      _id: { $in: orders.map((o: any) => o.gearMarketplaceId) },
    }).lean();

    // Pair every order with its existing breakdown entry (to keep paid flags)
    const oldEntries: any[] = [...(p.serviceProviders || [])];
    const used = new Set<number>();
    let ambiguous = false;

    const newEntries = orders.map((order: any) => {
      const item = items.find((g: any) => g._id.toString() === order.gearMarketplaceId?.toString());
      if (!item) throw new Error(`${tag}: gear item ${order.gearMarketplaceId} not found`);

      // 1) entry with this gearOrderId, 2) otherwise first unused entry of this seller
      let idx = oldEntries.findIndex(
        (e, i) => !used.has(i) && e.gearOrderId?.toString() === order._id.toString(),
      );
      if (idx === -1) {
        const sellerIdxs = oldEntries
          .map((e, i) => i)
          .filter((i) => !used.has(i) && !oldEntries[i].gearOrderId &&
            oldEntries[i].serviceProviderId?.toString() === order.sellerId?.toString());
        // same seller with several legacy entries and different paid flags → cannot tell which is which
        if (sellerIdxs.length > 1 &&
            new Set(sellerIdxs.map((i) => !!oldEntries[i].serviceProviderPaid)).size > 1) {
          ambiguous = true;
        }
        idx = sellerIdxs[0] ?? -1;
      }
      if (idx !== -1) used.add(idx);
      const old = idx !== -1 ? oldEntries[idx] : {};

      return {
        ...old,
        serviceProviderId: order.sellerId,
        gearOrderId: order._id,
        ...calculateGearOrderPayout(item as any),
      };
    });

    if (ambiguous) {
      console.log(`SKIP ${tag}: same seller has several legacy entries with different paid flags`);
      skipped++;
      continue;
    }

    const newAmount = round2(newEntries.reduce((s, e) => s + e.amount, 0));
    const newCommission = round2(newEntries.reduce((s, e) => s + e.commission, 0));
    const newNet = round2(newEntries.reduce((s, e) => s + e.netAmount, 0));

    // Item prices changed since purchase → recomputed numbers would be wrong
    if (!same(newAmount, p.amount)) {
      console.log(`SKIP ${tag}: amount mismatch (paid ${p.amount}, items now give ${newAmount}), check by hand`);
      skipped++;
      continue;
    }

    const entriesChanged =
      newEntries.length !== oldEntries.length ||
      newEntries.some((e, i) => {
        const o = oldEntries.find((x) => x.gearOrderId?.toString() === e.gearOrderId.toString()) ?? oldEntries[i] ?? {};
        return !same(e.commission, o.commission) || !same(e.netAmount, o.netAmount) || !o.gearOrderId;
      });

    if (same(newCommission, p.commission) && same(newNet, p.netAmount) && !entriesChanged) {
      unchanged++;
      continue;
    }

    console.log(
      `FIX  ${tag}: commission ${p.commission} → ${newCommission}, netAmount ${p.netAmount} → ${newNet}`,
    );
    for (const e of newEntries) {
      console.log(`       seller ${e.serviceProviderId} order ${e.gearOrderId}: commission ${e.commission}, net ${e.netAmount}`);
    }

    if (APPLY) {
      await Payment.updateOne(
        { _id: p._id },
        { $set: { commission: newCommission, netAmount: newNet, serviceProviders: newEntries } },
      );
    }
    changed++;
  }

  console.log(
    `\nDone. ${APPLY ? 'Updated' : 'Would update'}: ${changed}, already correct: ${unchanged}, skipped: ${skipped}`,
  );
  await mongoose.disconnect();
}

run().catch(async (err) => {
  console.error(err);
  await mongoose.disconnect();
  process.exit(1);
});
