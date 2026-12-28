/** Stands in for `node:zlib`, which the simulated bash only needs for commands that no lab uses (gzip, tar). */
const refuse = () => {
  throw new Error('not available in the browser');
};
export const gunzipSync = refuse;
export const gzipSync = refuse;
export const constants = {};
export default { gunzipSync, gzipSync, constants };
