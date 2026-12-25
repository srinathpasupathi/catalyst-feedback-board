'use strict';
// The tables from the README.
const int = { type: 'int', mandatory: true };
const TABLES = {
  BoardIdeas: {
    idea_id: { unique: true, max: 36, mandatory: true }, author_hash: { max: 64, mandatory: true }, idea_title: { max: 100, mandatory: true },
    idea_details: { max: 10000 }, idea_state: { max: 10, mandatory: true }, created_ms: int,
  },
  BoardVotes: {
    vote_key: { unique: true, max: 110, mandatory: true }, idea_id: { max: 36, mandatory: true },
    visitor_hash: { max: 64, mandatory: true }, created_ms: int,
  },
  BoardPlaces: { place_key: { unique: true, max: 110, mandatory: true }, place_scope: { max: 100, mandatory: true }, place_day: int },
};
module.exports = { TABLES };
