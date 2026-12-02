"use strict"

// node tests/hex.test.js

const assert = require("node:assert/strict")
const H = require("../hex.js")

let failures = 0
function test(name, fn) {
	try {
		fn()
		console.log("PASS " + name)
	} catch (error) {
		failures++
		console.error("FAIL " + name)
		console.error(error && error.stack || error)
	}
}

test("label / fromLabel 往返", () => {
	for (const text of ["A01", "R09", "E31", "KK19", "QQ31", "II31"]) {
		const hex = H.fromLabel(text)
		assert.ok(hex, text + " 应能解析")
		assert.equal(H.label(hex.q, hex.r), text)
	}
	assert.equal(H.label(0, 0), "A01")
	assert.equal(H.label(17, 8), "R09")
	assert.equal(H.label(4, 30), "E31")
	assert.equal(H.fromLabel("A32"), null, "偶数列第 32 行越界")
	assert.equal(H.fromLabel("ZZ99"), null)
})

test("邻居距离为 1 且数量正确", () => {
	for (const text of ["A01", "R09", "M20", "KK19", "QQ31"]) {
		const hex = H.fromLabel(text)
		const list = H.neighbors(hex)
		assert.ok(list.length >= 2, text + " 邻居过少")
		for (const next of list) {
			assert.equal(H.distance(hex, next), 1, text + " → " + H.label(next.q, next.r))
			assert.equal(H.adjacent(hex, next), true)
		}
	}
})

test("距离公式与轴向坐标一致", () => {
	const a = H.fromLabel("A01")
	const b = H.fromLabel("A02")
	assert.equal(H.distance(a, b), 1)
	assert.equal(H.distance(a, H.fromLabel("C01")), 2)
	assert.equal(H.distance(H.fromLabel("R09"), H.fromLabel("R09")), 0)
})

test("Kerch 海峡相邻对", () => {
	assert.equal(H.label(36, 18), "KK19")
	assert.equal(H.label(36, 19), "KK20")
	const a = H.fromLabel("KK19")
	const b = H.fromLabel("KK20")
	assert.equal(H.distance(a, b), 1)
})

test("center 使用 odd-q 偏移", () => {
	const even = H.center(H.fromLabel("A01"))
	const odd = H.center(H.fromLabel("B01"))
	assert.equal(even.x, H.GEOMETRY.x0)
	assert.equal(odd.x, H.GEOMETRY.x0 + H.GEOMETRY.dx)
	// q 偶：r 偏移半行
	assert.ok(Math.abs(even.y - (H.GEOMETRY.y0 + 0.5 * H.GEOMETRY.dy)) < 1e-6)
	assert.ok(Math.abs(odd.y - (H.GEOMETRY.y0 + 0 * H.GEOMETRY.dy)) < 1e-6)
})

if (failures) {
	console.error(failures + " hex test(s) failed")
	process.exit(1)
}
console.log("All hex tests passed")
