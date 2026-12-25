'use strict';
// The only file that talks to Catalyst.
const { zcAuth } = require('@zcatalyst/auth');
const { Datastore } = require('@zcatalyst/datastore');

const IDEAS = 'BoardIdeas';
const VOTES = 'BoardVotes';
const PLACES = 'BoardPlaces';
// Without "Is Unique" on these, one visitor could vote many times and the limits would not hold.
const UNIQUE_COLUMNS = [[IDEAS, 'idea_id'], [VOTES, 'vote_key'], [PLACES, 'place_key']];
const LIST_SIZE = 200; // the newest public ideas that the page shows
const IN_SIZE = 50;
let uniqueColumnsChecked = false;

// Only ids, hashes, days and fixed words go into a query. Text from visitors never does.
function literal(value) {
  if (!/^[a-z0-9.-]{1,110}$/.test(value)) throw new Error('Unsafe value for a ZCQL query');
  return `'${value}'`;
}
const list = (values) => `(${values.map(literal).join(',')})`;

const toIdea = (row) => ({
  rowId: String(row.ROWID), id: row.idea_id, author: row.author_hash, title: row.idea_title,
  details: row.idea_details || '', state: row.idea_state, createdAt: Number(row.created_ms), // numbers come back as text
});
const IDEA_COLUMNS = 'ROWID, idea_id, author_hash, idea_title, idea_details, idea_state, created_ms';

async function openStore(req) {
  // Admin scope, because visitors have no account and the tables are closed to everyone else.
  // This function is the only guard: public routes never return hashes or ideas that are not public.
  const app = await zcAuth.init(req, { scope: 'admin' });
  // Always pass the app to the service class, so calls run with the scope you chose.
  const db = new Datastore(app);
  const select = async (table, zcql) => (await db.executeZCQLQuery(zcql)).map((row) => row[table]);
  const count = async (table, where) => Number((await select(table, `SELECT COUNT(ROWID) FROM ${table} WHERE ${where}`))[0]?.['COUNT(ROWID)'] || 0);

  // true if this call added the row, false if a row with the same unique value was there.
  async function insertOnce(table, row) {
    try {
      await db.table(table).insertRow(row);
      return true;
    } catch (err) {
      if (err?.code === 'DUPLICATE_VALUE') return false;
      throw err;
    }
  }

  return {
    async assertUniqueColumns() {
      if (uniqueColumnsChecked) return;
      for (const [table, name] of UNIQUE_COLUMNS) {
        const column = (await db.table(table).getAllColumns()).find((c) => c.column_name === name);
        if (!column || String(column.is_unique) !== 'true') throw new Error(`${table}.${name} must exist and have "Is Unique" ticked`);
      }
      uniqueColumnsChecked = true;
    },

    async findIdea(id) {
      const [row] = await select(IDEAS, `SELECT ${IDEA_COLUMNS} FROM ${IDEAS} WHERE idea_id = ${literal(id)}`);
      return row && toIdea(row);
    },
    async listIdeas(states) {
      return (await select(IDEAS, `SELECT ${IDEA_COLUMNS} FROM ${IDEAS} WHERE idea_state IN ${list(states)} ` +
        `ORDER BY created_ms DESC LIMIT 1, ${LIST_SIZE}`)).map(toIdea);
    },
    // The first number in LIMIT is a position that starts at 1.
    async listIdeasByState(state, from, size) {
      return (await select(IDEAS, `SELECT ${IDEA_COLUMNS} FROM ${IDEAS} WHERE idea_state = ${literal(state)} ` +
        `ORDER BY created_ms ASC LIMIT ${Number(from)}, ${Number(size)}`)).map(toIdea);
    },
    insertIdea: (idea) => insertOnce(IDEAS, {
      idea_id: idea.id, author_hash: idea.author, idea_title: idea.title,
      ...(idea.details && { idea_details: idea.details }), idea_state: idea.state, created_ms: idea.createdAt,
    }),
    setState: (rowId, state) => db.table(IDEAS).updateRow({ ROWID: rowId, idea_state: state }),

    // Totals are always counted from the rows. There is no counter that could drift.
    async countVotes(ids, visitor) {
      const totals = new Map();
      const mine = new Set();
      for (let i = 0; i < ids.length; i += IN_SIZE) {
        const some = list(ids.slice(i, i + IN_SIZE));
        // At most one row for each idea comes back, so this stays far below the 300 rows of one query.
        for (const row of await select(VOTES, `SELECT idea_id, COUNT(ROWID) FROM ${VOTES} WHERE idea_id IN ${some} GROUP BY idea_id`)) {
          totals.set(row.idea_id, Number(row['COUNT(ROWID)']));
        }
        if (!visitor) continue;
        for (const row of await select(VOTES, `SELECT idea_id FROM ${VOTES} WHERE visitor_hash = ${literal(visitor)} AND idea_id IN ${some}`)) {
          mine.add(row.idea_id);
        }
      }
      return { totals, mine };
    },
    countVotesFor: (id) => count(VOTES, `idea_id = ${literal(id)}`),
    async findVote(id, visitor) {
      const [row] = await select(VOTES, `SELECT ROWID FROM ${VOTES} WHERE vote_key = ${literal(`${id}.${visitor}`)}`);
      return row ? String(row.ROWID) : null;
    },
    // A duplicate means that the vote is there: from another tab, or from our own insert that the SDK repeated.
    insertVote: ({ id, visitor, now }) => insertOnce(VOTES, { vote_key: `${id}.${visitor}`, idea_id: id, visitor_hash: visitor, created_ms: now }),
    deleteVote: (rowId) => db.table(VOTES).deleteRow(rowId).catch((err) => {
      if (err?.statusCode !== 404) throw err; // Gone already, for example because the SDK sent the delete twice.
    }),

    countPlaces: (scope) => count(PLACES, `place_scope = ${literal(scope)}`),
    insertPlace: ({ key, scope, day }) => insertOnce(PLACES, { place_key: key, place_scope: scope, place_day: Number(day.replaceAll('-', '')) }),
    async deletePlacesBefore(day, batches = 10, size = 100) {
      let deleted = 0;
      for (let i = 0; i < batches; i++) {
        const rows = await select(PLACES, `SELECT ROWID FROM ${PLACES} WHERE place_day < ${Number(day.replaceAll('-', ''))} LIMIT 1, ${size}`);
        if (rows.length) {
          await db.table(PLACES).deleteRows(rows.map((row) => String(row.ROWID))).catch((err) => {
            if (err?.code !== 'INVALID_ID') throw err; // Another cleanup was faster.
          });
        }
        deleted += rows.length;
        if (rows.length < size) return { deleted, more: false };
      }
      return { deleted, more: true };
    },
  };
}

module.exports = { openStore };
