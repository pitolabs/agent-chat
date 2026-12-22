"use client";
import { type RefObject, useEffect, useRef } from "react";

const BAR = 3;
const GAP = 2;

/** The live level of the microphone as scrolling bars, newest on the right (drawn on a canvas, outside React). */
export function Waveform({ analyser }: { analyser: RefObject<AnalyserNode | null> }) {
	const canvas = useRef<HTMLCanvasElement>(null);
	useEffect(() => {
		const element = canvas.current;
		const context = element?.getContext("2d");
		if (!element || !context) return;
		const levels: number[] = [];
		let frame = 0;
		let last = 0;
		let samples: Float32Array<ArrayBuffer> | undefined;
		function draw(now: number) {
			frame = requestAnimationFrame(draw);
			if (!element || !context) return;
			const ratio = window.devicePixelRatio || 1;
			const width = element.clientWidth;
			const height = element.clientHeight;
			if (element.width !== Math.round(width * ratio) || element.height !== Math.round(height * ratio)) {
				element.width = Math.round(width * ratio);
				element.height = Math.round(height * ratio);
			}
			const node = analyser.current;
			if (now - last >= 50) {
				last = now;
				let level = 0;
				if (node) {
					if (samples?.length !== node.fftSize) samples = new Float32Array(node.fftSize);
					node.getFloatTimeDomainData(samples);
					let sum = 0;
					for (const value of samples) sum += value * value;
					// Speech sits around 0.02-0.2 RMS: a square root spreads it over the height.
					level = Math.min(1, Math.sqrt(Math.sqrt(sum / samples.length)) * 1.6);
				}
				levels.push(level);
				const fit = Math.ceil(width / (BAR + GAP));
				if (levels.length > fit) levels.splice(0, levels.length - fit);
			}
			context.setTransform(ratio, 0, 0, ratio, 0, 0);
			context.clearRect(0, 0, width, height);
			context.fillStyle = getComputedStyle(element).color;
			for (let i = 0; i < levels.length; i++) {
				const x = width - (levels.length - i) * (BAR + GAP);
				const h = Math.max(2, levels[i] * height);
				context.beginPath();
				context.roundRect(x, (height - h) / 2, BAR, h, BAR / 2);
				context.fill();
			}
		}
		frame = requestAnimationFrame(draw);
		return () => cancelAnimationFrame(frame);
	}, [analyser]);
	return <canvas ref={canvas} aria-hidden className="h-8 min-w-0 flex-1 text-foreground/70" />;
}
