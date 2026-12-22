import type { APIRoute } from 'astro';
import { checkAccess } from '../../../../../lib/catalog/access';
import { peerAddress } from '../../../../../lib/server/client-ip';
import { answerLogo } from '../../../../../lib/catalog/api';
import { catalog, catalogAccess } from '../../../../../lib/catalog/instance';

// The logo of the Series of an Edition (ATO-60), with the access rule of a cover.
export const GET: APIRoute = async (context) => {
  const { params, request } = context;
  const access = checkAccess(request, peerAddress(context), await catalogAccess());
  return 'refused' in access ? access.refused : answerLogo(catalog(), params.isbn);
};
