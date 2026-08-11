<script lang="ts">
  import { afterUpdate, onDestroy, onMount } from "svelte";
  type PlotData = { columns: string[]; rows: string[][] };

  export let record: PlotData;

  const COLORS = ["#4fc1ff", "#dcdcaa", "#c586c0", "#89d185", "#f48771", "#ce9178", "#9cdcfe", "#b5cea8"];
  const MAX_SERIES = 16;
  const MAX_PLOT_POINTS = 4096;
  let canvas: HTMLCanvasElement | null = null;
  let host: HTMLDivElement | null = null;
  let observer: ResizeObserver | null = null;

  function numericValue(value: string) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }

  function draw() {
    if (!canvas || !host) {
      return;
    }
    const width = Math.max(320, host.clientWidth);
    const height = Math.max(240, host.clientHeight);
    const scale = window.devicePixelRatio || 1;
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;

    const context = canvas.getContext("2d");
    if (!context) {
      return;
    }
    context.setTransform(scale, 0, 0, scale, 0, 0);
    context.clearRect(0, 0, width, height);

    const padding = { top: 20, right: 24, bottom: 28, left: 54 };
    const plotWidth = Math.max(1, width - padding.left - padding.right);
    const plotHeight = Math.max(1, height - padding.top - padding.bottom);
    const seriesCount = Math.min(record.columns.length, MAX_SERIES);
    const sampleStep = Math.max(1, Math.ceil(record.rows.length / MAX_PLOT_POINTS));
    const sampledRows: number[] = [];
    for (let row = 0; row < record.rows.length; row += sampleStep) sampledRows.push(row);
    if (record.rows.length > 0 && sampledRows.at(-1) !== record.rows.length - 1) {
      sampledRows.push(record.rows.length - 1);
    }
    const series = Array.from({ length: seriesCount }, (_, column) =>
      sampledRows.map((row) => numericValue(record.rows[row]?.[column] ?? "")));
    let minimum = Number.POSITIVE_INFINITY;
    let maximum = Number.NEGATIVE_INFINITY;
    for (const points of series) {
      for (const value of points) {
        if (value === null) continue;
        minimum = Math.min(minimum, value);
        maximum = Math.max(maximum, value);
      }
    }
    if (!Number.isFinite(minimum) || !Number.isFinite(maximum)) {
      return;
    }
    if (minimum === maximum) {
      const paddingValue = Math.abs(minimum) * 0.05 || 1;
      minimum -= paddingValue;
      maximum += paddingValue;
    }

    context.fillStyle = "#1e1e1e";
    context.fillRect(0, 0, width, height);
    context.strokeStyle = "#353535";
    context.lineWidth = 1;
    context.font = "11px sans-serif";
    context.fillStyle = "#858585";
    for (let line = 0; line <= 4; line += 1) {
      const ratio = line / 4;
      const y = padding.top + ratio * plotHeight;
      context.beginPath();
      context.moveTo(padding.left, y + 0.5);
      context.lineTo(width - padding.right, y + 0.5);
      context.stroke();
      const label = (maximum - ratio * (maximum - minimum)).toPrecision(5);
      context.fillText(label, 6, y + 4);
    }
    context.strokeStyle = "#696969";
    context.beginPath();
    context.moveTo(padding.left + 0.5, padding.top);
    context.lineTo(padding.left + 0.5, height - padding.bottom);
    context.lineTo(width - padding.right, height - padding.bottom + 0.5);
    context.stroke();

    series.forEach((points, seriesIndex) => {
      context.strokeStyle = COLORS[seriesIndex % COLORS.length];
      context.lineWidth = 1.5;
      context.beginPath();
      let started = false;
      points.forEach((value, pointIndex) => {
        if (value === null) {
          started = false;
          return;
        }
        const rowIndex = sampledRows[pointIndex] ?? 0;
        const x = padding.left
          + (rowIndex / Math.max(record.rows.length - 1, 1)) * plotWidth;
        const y = padding.top + ((maximum - value) / (maximum - minimum)) * plotHeight;
        if (!started) {
          context.moveTo(x, y);
          started = true;
        } else {
          context.lineTo(x, y);
        }
      });
      context.stroke();
    });
  }

  onMount(() => {
    observer = new ResizeObserver(draw);
    if (host) {
      observer.observe(host);
    }
    draw();
  });

  afterUpdate(draw);
  onDestroy(() => observer?.disconnect());

  $: hasNumericValues = record.rows.some((row) =>
    row.slice(0, MAX_SERIES).some((value) => numericValue(value) !== null));
  $: plottedSeries = record.columns.slice(0, MAX_SERIES);
</script>

<section class="array-plot" bind:this={host} aria-label="Array plot">
  {#if record.rows.length === 0}
    <div class="array-plot-state">Load array data in the Data view to plot it.</div>
  {:else if !hasNumericValues}
    <div class="array-plot-state">Plot is available for real numeric values.</div>
  {:else}
    <canvas bind:this={canvas}></canvas>
    <div class="array-plot-legend" aria-label="Plot series">
      {#each plottedSeries as column, index}
        <span class="array-plot-legend-item">
          <span class="array-plot-swatch" style={`background: ${COLORS[index % COLORS.length]}`}></span>
          {column}
        </span>
      {/each}
      {#if record.columns.length > MAX_SERIES}
        <span class="array-plot-more">+{record.columns.length - MAX_SERIES} more</span>
      {/if}
    </div>
  {/if}
</section>

<style>
  .array-plot {
    position: relative;
    display: flex;
    flex-direction: column;
    width: 100%;
    height: 100%;
    min-width: 0;
    min-height: 0;
    overflow: hidden;
    background: #1e1e1e;
  }

  canvas {
    display: block;
    flex: 1 1 auto;
    min-height: 0;
  }

  .array-plot-state {
    display: grid;
    place-items: center;
    height: 100%;
    color: #999999;
    font-size: 12px;
  }

  .array-plot-legend {
    display: flex;
    flex: 0 0 auto;
    flex-wrap: wrap;
    gap: 6px 14px;
    max-height: 52px;
    overflow: auto;
    padding: 6px 12px;
    border-top: 1px solid #333333;
    color: #bdbdbd;
    background: #252526;
    font-size: 11px;
  }

  .array-plot-legend-item {
    display: inline-flex;
    align-items: center;
    gap: 5px;
  }

  .array-plot-swatch {
    width: 9px;
    height: 2px;
  }

  .array-plot-more {
    color: #858585;
  }
</style>
