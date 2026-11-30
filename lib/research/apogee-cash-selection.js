'use strict';

function apogeeCashSelection(tableView) {
  const section = tableView.sections.find(section => section.section_key === 'consideration-hero');
  const table = section?.tables.find(table => table.table_key === 'consideration-components');
  const rowIndex = table?.rows.findIndex(row => row.subject === 'Cash');
  const amount = table?.rows[rowIndex]?.cells.find(cell => cell.column_id === 'amount');
  if (!amount?.component_ids?.length || !amount.fact_ids?.length) return null;
  // The visible summary row embeds the per-share calculation from the amount table.
  const summary = section.tables.find(table => table.table_key === 'consideration-structure');
  const column = summary?.rows[0]?.cells.find(cell => cell.options?.some(option =>
    option.fact_id === amount.fact_ids[0] || option.fact_ids?.includes(amount.fact_ids[0])));
  return { tableKey: column ? summary.table_key : table.table_key, rowIndex: column ? 0 : rowIndex,
    columnId: column?.column_id || amount.column_id, componentId: amount.component_ids[0],
    componentIds: amount.component_ids, factId: amount.fact_ids[0], sourceTab: true };
}

module.exports = { apogeeCashSelection };
