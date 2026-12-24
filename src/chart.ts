/** The drawing of a chart as numbers and SVG paths, for the app and for the pages about each film. */
export interface Series {
  name: string;
  color: string;
  /** One value per x position. Missing values break the line. */
  values: (number | null)[];
}

export const WIDTH = 320;
export const HEIGHT = 168;
export const LEFT = 30;
export const RIGHT = 306;
export const TOP = 12;
export const BOTTOM = 134;

export function plot(x: number[], series: Series[]) {
  const all = series.flatMap((line) => line.values.filter((value) => value !== null));
  const step = Math.max(...all) - Math.min(0, ...all) > 2 ? 1 : 0.5;
  const min = Math.min(0, Math.floor(Math.min(...all) / step) * step);
  const max = Math.ceil(Math.max(...all) / step) * step;
  const px = (value: number) => LEFT + ((value - x[0]!) / (x.at(-1)! - x[0]!)) * (RIGHT - LEFT);
  const py = (value: number) => BOTTOM - ((value - min) / (max - min)) * (BOTTOM - TOP);

  const paths = series.map((line) => {
    let path = "";
    let drawing = false;

    line.values.forEach((value, i) => {
      if (value === null) {
        drawing = false;

        return;
      }

      path += `${drawing ? "L" : "M"}${px(x[i]!).toFixed(1)} ${py(value).toFixed(1)}`;
      drawing = true;
    });

    return path;
  });

  return {
    px,
    py,
    paths,
    yTicks: Array.from({ length: Math.round((max - min) / step) + 1 }, (_, i) => min + i * step),
  };
}
