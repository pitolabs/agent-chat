import { describe, expect, test } from "bun:test";
import { attachmentError, defaultAttachments as policy } from "../src/attachments.ts";
import { defaultLabels } from "../src/labels.ts";

const MiB = 1024 * 1024;
const labels = defaultLabels("Assistente");
const bytes = new Uint8Array(10 * MiB + 1);
const file = (size: number, type = "application/pdf") => new File([bytes.subarray(0, size)], "anexo", { type });
const check = (candidate: File, count = 0, total = 0) => attachmentError(policy, candidate, count, total, labels);

describe("default attachment limits", () => {
	test("takes PDF, JPEG, PNG and WebP only", () => {
		for (const type of ["application/pdf", "image/jpeg", "image/png", "image/webp"])
			expect(check(file(1, type))).toBeUndefined();
		for (const type of ["image/gif", "image/svg+xml", "text/plain", ""])
			expect(check(file(1, type))).toBe(labels.attachmentType);
	});
	test("a file may have 10 MiB and not a byte more", () => {
		expect(check(file(10 * MiB))).toBeUndefined();
		expect(check(file(10 * MiB + 1))).toBe(labels.attachmentTooBig(10));
	});
	test("the fifth file is the last one", () => {
		expect(check(file(1), 4)).toBeUndefined();
		expect(check(file(1), 5)).toBe(labels.attachmentCount(5));
	});
	test("files may add up to 20 MiB and not a byte more", () => {
		expect(check(file(MiB), 2, 19 * MiB)).toBeUndefined();
		expect(check(file(MiB), 2, 19 * MiB + 1)).toBe(labels.attachmentTotal(20));
	});
});
