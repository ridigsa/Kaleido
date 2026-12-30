// Parses each wallet request, calls the service and sends its answer. A user
// only ever reads their own wallet: there is no wallet id to ask for.

import { parseOr400 } from '../../lib/errors.js';
import * as schemas from './schemas.js';
import * as service from './service.js';

export async function getWallet(req, res) {
  res.json(await service.getWallet({ user: req.user }));
}

export async function listTransactions(req, res) {
  const query = parseOr400(schemas.transactionsQuery, req.query);
  res.json(await service.listTransactions({ user: req.user, ...query }));
}
