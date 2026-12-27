const POSITIVE_INT_RE = /^\d+$/;

export function parseFieldsMode(query = {}, { allowedModes = ['summary', 'full'] } = {}) {
  const raw = query?.fields;
  if (raw === undefined || raw === null || String(raw).trim() === '') {
    return { valid: true, fields: 'summary' };
  }
  const clean = String(raw).trim().toLowerCase();
  if (allowedModes.includes(clean)) {
    return { valid: true, fields: clean };
  }
  return {
    valid: false,
    status: 400,
    message: `Unsupported 'fields' value '${raw}'. Valid values are: ${allowedModes.join(', ')}.`
  };
}

export function parsePaginationParams(query = {}, { defaultLimit = 50, maxLimit = 200 } = {}) {
  const rawPage = query?.page;
  const rawLimit = query?.limit;
  const hasPage = rawPage !== undefined && String(rawPage).trim() !== '';
  const hasLimit = rawLimit !== undefined && String(rawLimit).trim() !== '';

  if (!hasPage && !hasLimit) {
    return {
      valid: true,
      enabled: false,
      mode: 'unbounded',
      page: 1,
      limit: null,
      limitAll: true
    };
  }

  let page = 1;
  if (hasPage) {
    const cleanPage = String(rawPage).trim();
    if (!POSITIVE_INT_RE.test(cleanPage)) {
      return {
        valid: false,
        status: 400,
        message: "Invalid 'page' parameter. Must be a positive integer >= 1."
      };
    }
    page = Number(cleanPage);
    if (!Number.isSafeInteger(page) || page < 1 || page > 100000) {
      return {
        valid: false,
        status: 400,
        message: "Invalid 'page' parameter. Must be an integer between 1 and 100000."
      };
    }
  }

  let limitAll = false;
  let limit = defaultLimit;
  if (hasLimit) {
    const cleanLimit = String(rawLimit).trim().toLowerCase();
    if (cleanLimit === 'all') {
      limitAll = true;
      limit = null;
    } else if (!POSITIVE_INT_RE.test(cleanLimit)) {
      return {
        valid: false,
        status: 400,
        message: `Invalid 'limit' parameter '${rawLimit}'. Must be an integer between 1 and ${maxLimit}, or 'all'.`
      };
    } else {
      limit = Number(cleanLimit);
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > maxLimit) {
        return {
          valid: false,
          status: 400,
          message: `Invalid 'limit' parameter '${rawLimit}'. Must be between 1 and ${maxLimit}, or 'all'.`
        };
      }
    }
  }

  return {
    valid: true,
    enabled: true,
    mode: limitAll ? 'all' : 'paged',
    page,
    limit,
    limitAll
  };
}

export function applyPagination(items = [], parsed = { enabled: false, page: 1, limit: null, limitAll: true }) {
  const list = Array.isArray(items) ? items : [];
  const totalCount = list.length;

  if (!parsed || !parsed.enabled || parsed.limitAll || !parsed.limit) {
    const page = parsed?.page || 1;
    const sliced = page > 1 ? [] : list;
    return {
      items: sliced,
      pagination: {
        totalCount,
        page,
        limit: null,
        totalPages: totalCount > 0 ? 1 : 0,
        hasMore: false,
        hasPrevious: page > 1 && totalCount > 0,
        paginated: Boolean(parsed?.enabled)
      }
    };
  }

  const { page, limit } = parsed;
  const totalPages = totalCount > 0 ? Math.ceil(totalCount / limit) : 0;
  const offset = (page - 1) * limit;
  const sliced = offset < totalCount ? list.slice(offset, offset + limit) : [];

  return {
    items: sliced,
    pagination: {
      totalCount,
      page,
      limit,
      totalPages,
      hasMore: page < totalPages,
      hasPrevious: page > 1 && totalCount > 0,
      paginated: true
    }
  };
}

export default {
  parseFieldsMode,
  parsePaginationParams,
  applyPagination
};
