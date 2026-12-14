export const kg = (n: number | string) =>
  `${Number(n).toLocaleString("en", { maximumFractionDigits: 2 })} kg`;

export const niceDate = (d: string) =>
  new Date(d + "T00:00:00").toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });

/** Today's date as YYYY-MM-DD, in local time. */
export const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
