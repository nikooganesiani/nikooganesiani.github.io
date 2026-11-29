export const categoryBrowseSize = 64;

const categoryPath = /^\/(?:(?:ru|en)\/)?category(?:\/[a-zA-Z0-9][a-zA-Z0-9_-]*){0,2}\/$/;

export function categoryBrowseRoute(path, page) {
  return categoryPath.test(path) && Number.isSafeInteger(page) && page > 1
    ? path + '_browse/' + page + '/'
    : null;
}

export function categoryBrowseRequest(url) {
  const page = url.searchParams.get('browse');
  if (!page || !/^[1-9][0-9]{0,5}$/.test(page)) return null;
  const path = url.pathname.endsWith('/') ? url.pathname : url.pathname + '/';
  return categoryBrowseRoute(path, Number(page));
}
