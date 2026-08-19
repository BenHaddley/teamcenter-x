import { db } from './db.js';

export const CURRENCIES = new Set(['USD', 'NZD', 'AUD', 'EUR', 'GBP', 'CAD', 'JPY', 'CNY']);
export const COST_CATEGORIES = new Set(['Purchased Material', 'Manufactured Material', 'Labor', 'Machine', 'Overhead', 'External Processing', 'Packaging', 'Other']);

const today = () => new Date().toISOString().slice(0, 10);
const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
const finite = (n) => Number.isFinite(n);

function withinDateRange(from, to, asOf) {
  if (from && asOf < from) return false;
  if (to && asOf > to) return false;
  return true;
}

/** Picks the applicable quantity break: the highest min_quantity at or below the requested quantity. */
export function selectBreak(breaks, quantity) {
  const applicable = breaks.filter((b) => b.min_quantity <= quantity).sort((a, b) => b.min_quantity - a.min_quantity);
  return applicable[0] || null;
}

function quoteRow(quoteId) {
  return db.prepare(`SELECT q.*, sp.item_id, sp.item_revision_id, sp.approved AS part_approved, sp.lead_time_days,
      s.id AS supplier_pk, s.supplier_id AS supplier_code, s.name AS supplier_name, s.status AS supplier_status
    FROM supplier_quotes q JOIN supplier_parts sp ON sp.id = q.supplier_part_id JOIN suppliers s ON s.id = sp.supplier_id
    WHERE q.id = ?`).get(quoteId);
}

function quoteIsValid(quote, asOf) {
  if (!['Received', 'Accepted'].includes(quote.status)) return false;
  return withinDateRange(quote.valid_from, quote.valid_to, asOf);
}

/** All supplier-part/quote options for an item revision, valid or not (stale ones are flagged, not hidden). */
export function sourcingOptions(itemRevisionId, quantity, asOf = today()) {
  const parts = db.prepare(`SELECT sp.*, s.supplier_id AS supplier_code, s.name AS supplier_name, s.status AS supplier_status
    FROM supplier_parts sp JOIN suppliers s ON s.id = sp.supplier_id WHERE sp.item_revision_id = ?
    UNION
    SELECT sp.*, s.supplier_id AS supplier_code, s.name AS supplier_name, s.status AS supplier_status
    FROM supplier_parts sp JOIN suppliers s ON s.id = sp.supplier_id
    WHERE sp.item_revision_id IS NULL AND sp.item_id = (SELECT item_id FROM item_revisions WHERE id = ?)`).all(itemRevisionId, itemRevisionId);
  const options = [];
  for (const part of parts) {
    const quotes = db.prepare('SELECT * FROM supplier_quotes WHERE supplier_part_id = ? ORDER BY created_at DESC').all(part.id);
    for (const quote of quotes) {
      const breaks = db.prepare('SELECT * FROM quote_breaks WHERE quote_id = ? ORDER BY min_quantity').all(quote.id);
      const brk = selectBreak(breaks, quantity);
      const stale = !quoteIsValid(quote, asOf);
      options.push({
        supplierPartId: part.id, supplierId: part.supplier_id, supplierCode: part.supplier_code, supplierName: part.supplier_name,
        supplierStatus: part.supplier_status, approved: !!part.approved, preferred: !!part.preferred, leadTimeDays: part.lead_time_days,
        quoteId: quote.id, quoteStatus: quote.status, currency: quote.currency, validFrom: quote.valid_from, validTo: quote.valid_to,
        stale, unitCost: brk ? brk.unit_cost : null, break: brk, hasBreakForQuantity: !!brk,
      });
    }
  }
  return options;
}

/** Cost of a Buy item revision, respecting an explicit sourcing selection when present; never silently substitutes a stale selection. */
export function purchasedPartCost(itemRevisionId, quantity, asOf = today()) {
  const selection = db.prepare('SELECT * FROM sourcing_selections WHERE item_revision_id = ?').get(itemRevisionId);
  const warnings = [];
  if (selection) {
    const quote = quoteRow(selection.quote_id);
    if (!quote) return { unitCost: null, currency: null, warnings: ['selected sourcing quote no longer exists'], basis: 'selected-missing' };
    if (!quoteIsValid(quote, asOf)) {
      return { unitCost: null, currency: null, warnings: [`selected sourcing is stale: quote ${quote.quote_id} is ${quote.status === 'Received' || quote.status === 'Accepted' ? 'outside its valid date range' : quote.status.toLowerCase()}`], basis: 'selected-stale', supplierId: quote.supplier_pk, quoteId: quote.id };
    }
    const breaks = db.prepare('SELECT * FROM quote_breaks WHERE quote_id = ? ORDER BY min_quantity').all(quote.id);
    const brk = selectBreak(breaks, quantity);
    if (!brk) return { unitCost: null, currency: quote.currency, warnings: [`no quantity break on the selected quote applies to quantity ${quantity}`], basis: 'selected-no-break', supplierId: quote.supplier_pk, quoteId: quote.id };
    return { unitCost: brk.unit_cost, currency: quote.currency, warnings: [], basis: 'selected', supplierId: quote.supplier_pk, quoteId: quote.id, supplierName: quote.supplier_name };
  }
  const options = sourcingOptions(itemRevisionId, quantity, asOf).filter((o) => o.approved && !o.stale && o.hasBreakForQuantity);
  if (options.length === 0) return { unitCost: null, currency: null, warnings: ['no valid quote from an approved supplier is available'], basis: 'none' };
  const distinctParts = new Set(options.map((o) => o.supplierPartId));
  if (distinctParts.size > 1 || options.length > 1) {
    return { unitCost: null, currency: null, warnings: [`${options.length} valid sourcing options exist with no selection made — sourcing is ambiguous`], basis: 'ambiguous', options };
  }
  const only = options[0];
  return { unitCost: only.unitCost, currency: only.currency, warnings: [], basis: 'auto-single', supplierId: only.supplierId, quoteId: only.quoteId, supplierName: only.supplierName };
}

function manufacturedMaterialCost(itemRevisionId, asOf) {
  const records = db.prepare(`SELECT * FROM cost_records WHERE item_revision_id = ? AND category = 'Manufactured Material'`).all(itemRevisionId)
    .filter((r) => withinDateRange(r.effective_from, r.effective_to, asOf))
    .sort((a, b) => (b.effective_from || '').localeCompare(a.effective_from || ''));
  return records[0] || null;
}

/** Material-only leaf cost for one unit of an item revision, based on its Make/Buy intent. Operation cost is added separately at the assembly level. */
export function leafCost(itemRevisionId, quantity, asOf = today()) {
  const revision = db.prepare('SELECT * FROM item_revisions WHERE id = ?').get(itemRevisionId);
  const makeOrBuy = (revision?.make_or_buy || '').trim();
  if (makeOrBuy === 'Buy') {
    const r = purchasedPartCost(itemRevisionId, quantity, asOf);
    return { unitCost: r.unitCost, currency: r.currency, extendedCost: r.unitCost != null ? round2(r.unitCost * quantity) : null, warnings: r.warnings, source: 'Purchased', basis: r.basis, supplierId: r.supplierId, quoteId: r.quoteId };
  }
  if (makeOrBuy === 'Make') {
    const record = manufacturedMaterialCost(itemRevisionId, asOf);
    if (!record) return { unitCost: null, currency: null, extendedCost: null, warnings: ['no manufactured material cost recorded for this Make item'], source: 'Manufactured' };
    return { unitCost: record.amount, currency: record.currency, extendedCost: round2(record.amount * quantity), warnings: [], source: 'Manufactured' };
  }
  const purchased = purchasedPartCost(itemRevisionId, quantity, asOf);
  if (purchased.unitCost != null) return { unitCost: purchased.unitCost, currency: purchased.currency, extendedCost: round2(purchased.unitCost * quantity), warnings: ['Make/Buy not specified — used best available purchased cost'], source: 'Purchased', basis: purchased.basis };
  const record = manufacturedMaterialCost(itemRevisionId, asOf);
  if (record) return { unitCost: record.amount, currency: record.currency, extendedCost: round2(record.amount * quantity), warnings: ['Make/Buy not specified — used best available manufactured cost'], source: 'Manufactured' };
  if (purchased.warnings.length) return { unitCost: null, currency: null, extendedCost: null, warnings: purchased.warnings, source: 'Unknown' };
  return { unitCost: null, currency: null, extendedCost: null, warnings: ['Make/Buy not specified and no cost data is available'], source: 'Unknown' };
}

function operationCost(operation, quantity) {
  const wc = operation.work_center_id ? db.prepare('SELECT * FROM work_centers WHERE id = ?').get(operation.work_center_id) : null;
  const setupHours = (operation.setup_minutes || 0) / 60;
  const runHours = ((operation.run_minutes_per_unit || 0) / 60) * quantity;
  if ((setupHours > 0 || runHours > 0)) {
    if (!wc) return { cost: null, currency: null, warnings: [`operation "${operation.name}" has time but no work center assigned`] };
    const configured = wc.labor_rate_per_hour > 0 || wc.machine_rate_per_hour > 0 || wc.overhead_rate_per_hour > 0;
    if (!configured) return { cost: null, currency: null, warnings: [`work center ${wc.code} has no configured cost rate`] };
    const cost = round2(setupHours * wc.labor_rate_per_hour + runHours * wc.machine_rate_per_hour + (setupHours + runHours) * wc.overhead_rate_per_hour);
    return { cost, currency: wc.currency, warnings: [] };
  }
  return { cost: 0, currency: wc?.currency || null, warnings: [] };
}

/** Sums the operation costs of the process plan attached to a revision (its own assembly/sealing/test steps, not its children's). */
export function processPlanCost(itemRevisionId, quantity) {
  const plan = db.prepare(`SELECT * FROM process_plans WHERE item_revision_id = ? ORDER BY (status = 'Released') DESC, updated_at DESC LIMIT 1`).get(itemRevisionId);
  if (!plan) return { cost: 0, currency: null, warnings: [], operations: [], planId: null };
  const operations = db.prepare('SELECT * FROM process_operations WHERE process_plan_id = ? ORDER BY sequence').all(plan.id);
  let total = 0; const currencies = new Set(); const warnings = []; const lines = []; let anyMissing = false;
  for (const op of operations) {
    const r = operationCost(op, quantity);
    warnings.push(...r.warnings);
    if (r.cost != null) { total += r.cost; if (r.currency) currencies.add(r.currency); } else { anyMissing = true; }
    lines.push({ name: op.name, sequence: op.sequence, cost: r.cost, currency: r.currency, warnings: r.warnings });
  }
  if (currencies.size > 1) warnings.push('process operations use mixed currencies');
  const known = !anyMissing && currencies.size <= 1;
  return { cost: known ? round2(total) : null, currency: currencies.size === 1 ? [...currencies][0] : null, warnings, operations: lines, planId: plan.process_id };
}

function itemLabel(itemRevisionId) {
  return db.prepare(`SELECT i.item_id, i.name, r.revision FROM item_revisions r JOIN items i ON i.id = r.item_id WHERE r.id = ?`).get(itemRevisionId);
}

/** Builds a cost tree using pure EBOM structure — material cost only, no manufacturing operations. */
export function ebomRollup(itemRevisionId, quantity, asOf = today(), ancestors = new Set()) {
  const label = itemLabel(itemRevisionId);
  if (ancestors.has(itemRevisionId)) return { ...label, quantity, type: 'Cycle', missing: true, unitCost: null, currency: null, extendedCost: null, warnings: [`cycle detected at ${label?.item_id}`], children: [] };
  const nextAncestors = new Set(ancestors).add(itemRevisionId);
  const children = db.prepare('SELECT * FROM bom_lines WHERE parent_revision_id = ?').all(itemRevisionId);
  if (children.length === 0) {
    const leaf = leafCost(itemRevisionId, quantity, asOf);
    return { ...label, quantity, type: leaf.source === 'Purchased' ? 'Purchased' : leaf.source === 'Manufactured' ? 'Manufactured' : 'Unknown', missing: leaf.unitCost == null, unitCost: leaf.unitCost, currency: leaf.currency, extendedCost: leaf.extendedCost, warnings: leaf.warnings, children: [] };
  }
  const childNodes = children.map((line) => ebomRollup(line.child_revision_id, line.quantity * quantity, asOf, nextAncestors));
  return { ...label, quantity, type: 'Assembly', missing: childNodes.some((c) => c.missing), unitCost: null, currency: null, extendedCost: null, warnings: [], children: childNodes };
}

/** Builds a cost tree using the manufacturing structure — MBOM lines (falling back to EBOM structure where no MBOM is defined) plus each level's own process-plan operation cost. */
export function mbomRollup(itemRevisionId, quantity, asOf = today(), ancestors = new Set()) {
  const label = itemLabel(itemRevisionId);
  if (ancestors.has(itemRevisionId)) return { ...label, quantity, type: 'Cycle', missing: true, unitCost: null, currency: null, extendedCost: null, warnings: [`cycle detected at ${label?.item_id}`], children: [] };
  const nextAncestors = new Set(ancestors).add(itemRevisionId);
  let mbomLines = db.prepare('SELECT * FROM mbom_lines WHERE parent_revision_id = ?').all(itemRevisionId);
  let usedFallback = false;
  if (mbomLines.length === 0) {
    const ebomLines = db.prepare('SELECT * FROM bom_lines WHERE parent_revision_id = ?').all(itemRevisionId);
    if (ebomLines.length > 0) { usedFallback = true; mbomLines = ebomLines.map((l) => ({ ...l, source_bom_line_id: l.id, notes: '' })); }
  }
  const opCost = processPlanCost(itemRevisionId, quantity);
  const children = mbomLines.map((line) => {
    const node = mbomRollup(line.child_revision_id, line.quantity * quantity, asOf, nextAncestors);
    node.type = line.source_bom_line_id ? node.type : 'Manufacturing-only';
    return node;
  });
  if (opCost.planId) {
    children.push({ item_id: null, name: `Operations (${opCost.planId})`, revision: null, quantity, type: 'Operations', missing: opCost.cost == null, unitCost: null, currency: opCost.currency, extendedCost: opCost.cost, warnings: opCost.warnings, children: [] });
  }
  if (children.length === 0) {
    const leaf = leafCost(itemRevisionId, quantity, asOf);
    return { ...label, quantity, type: leaf.source === 'Purchased' ? 'Purchased' : leaf.source === 'Manufactured' ? 'Manufactured' : 'Unknown', missing: leaf.unitCost == null, unitCost: leaf.unitCost, currency: leaf.currency, extendedCost: leaf.extendedCost, warnings: leaf.warnings, children: [] };
  }
  return { ...label, quantity, type: 'Assembly', missing: children.some((c) => c.missing), unitCost: null, currency: null, extendedCost: null, warnings: usedFallback ? ['no MBOM defined at this level; used EBOM structure'] : [], children };
}

/** Flattens a cost tree into totals: known-cost sum, currency (or mixed-currency flag), completeness, and a flat warnings/missing-line list. */
export function summarizeTree(node) {
  const warnings = []; const missingLines = []; const currencies = new Set(); let total = 0;
  (function walk(n, path) {
    const here = n.item_id ? `${n.item_id}${n.revision ? `/${n.revision}` : ''}` : n.name;
    const fullPath = path ? `${path} → ${here}` : here;
    if (n.extendedCost != null) { total += n.extendedCost; if (n.currency) currencies.add(n.currency); }
    if (n.missing && n.children.length === 0) missingLines.push({ path: fullPath, type: n.type, warnings: n.warnings });
    for (const w of n.warnings) warnings.push(`${fullPath}: ${w}`);
    for (const child of n.children) walk(child, fullPath);
  })(node, '');
  const mixedCurrency = currencies.size > 1;
  const anyKnownCost = currencies.size > 0;
  const complete = !mixedCurrency && node.missing !== true && missingLines.length === 0;
  return {
    total: mixedCurrency || !anyKnownCost ? null : round2(total),
    currency: currencies.size === 1 ? [...currencies][0] : null,
    completeness: complete ? 'Complete' : 'Incomplete',
    mixedCurrency,
    warnings,
    missingLines,
  };
}

export function compareEbomMbom(itemRevisionId, quantity, asOf = today()) {
  const ebomTree = ebomRollup(itemRevisionId, quantity, asOf);
  const mbomTree = mbomRollup(itemRevisionId, quantity, asOf);
  const ebomSummary = summarizeTree(ebomTree);
  const mbomSummary = summarizeTree(mbomTree);
  let manufacturingOnlyCost = 0; let processCost = 0; const manufacturingOnlyCurrencies = new Set(); const processCurrencies = new Set();
  (function walk(n) {
    if (n.type === 'Manufacturing-only' && n.extendedCost != null) { manufacturingOnlyCost += n.extendedCost; if (n.currency) manufacturingOnlyCurrencies.add(n.currency); }
    if (n.type === 'Operations' && n.extendedCost != null) { processCost += n.extendedCost; if (n.currency) processCurrencies.add(n.currency); }
    for (const c of n.children) walk(c);
  })(mbomTree);
  const bothKnown = ebomSummary.total != null && mbomSummary.total != null && ebomSummary.currency === mbomSummary.currency;
  const difference = bothKnown ? round2(mbomSummary.total - ebomSummary.total) : null;
  const percentDifference = bothKnown && ebomSummary.total > 0 ? round2((difference / ebomSummary.total) * 100) : null;
  return {
    ebom: { total: ebomSummary.total, currency: ebomSummary.currency, completeness: ebomSummary.completeness, missingLines: ebomSummary.missingLines, tree: ebomTree },
    mbom: { total: mbomSummary.total, currency: mbomSummary.currency, completeness: mbomSummary.completeness, missingLines: mbomSummary.missingLines, tree: mbomTree,
      manufacturingOnlyCost: manufacturingOnlyCurrencies.size <= 1 ? round2(manufacturingOnlyCost) : null,
      processCost: processCurrencies.size <= 1 ? round2(processCost) : null },
    difference, percentDifference,
    comparable: bothKnown,
    note: bothKnown ? null : (ebomSummary.currency && mbomSummary.currency && ebomSummary.currency !== mbomSummary.currency ? 'EBOM and MBOM costs are in different currencies and cannot be directly compared' : 'one or both totals are incomplete'),
  };
}

export function calculateCost(itemRevisionId, method, quantity, asOf = today()) {
  const tree = method === 'MBOM' ? mbomRollup(itemRevisionId, quantity, asOf) : ebomRollup(itemRevisionId, quantity, asOf);
  const summary = summarizeTree(tree);
  return { method, quantity, asOf, tree, ...summary };
}

export { finite, quoteIsValid, quoteRow };
