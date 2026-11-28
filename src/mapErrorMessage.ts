export const getMapErrorMessage = (detail: string): string => {
  const trimmedDetail = detail.trim();
  return trimmedDetail.length === 0
    ? "Map tiles could not be loaded. Check your internet connection."
    : `Map tiles could not be loaded: ${trimmedDetail}`;
};
