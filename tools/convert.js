#!/usr/bin/env node
"use strict"

// 把电子版数据（TSV + 提取的内嵌资源）转换成 RTT 模块的 data.js / map.json。
// 用法：node tools/convert.js
//
// 输入（data/）：
//   TRCMapD-terrain.tsv      格号 / 地形 / 水域阻断邻格
//   TRCMapD-rail-links.tsv   铁路连接（起点 / 终点）
//   TRCMapD-setup.tsv        部署区（部署区 / NewGame 模板集结格 / 可部署陆格）
//   TrcSetup.Default.json    内嵌初始布置（Format 2 的 Game JSON）
//   Trc.Arrivals.txt         内嵌增援序列原文
//   TrcCounters.Index.txt    内嵌棋子索引（每行一个 asset key）
//
// 输出（模块根）：
//   data.js                  静态数据（规则层与浏览器重放共用，纯 JSON）
//   map.json                 地图（供 play.js 渲染）

const fs = require("fs")
const path = require("path")

const ROOT = path.dirname(__dirname)
const DATA = path.join(ROOT, "data")

// 电子版 Board.cs 的地图几何（odd-q：列偏移，y 随 q 的奇偶偏移半行）
const GEOMETRY = {
	dx: 78.795,
	dy: 90.304,
	x0: 52.808,
	y0: -2.217,
	side: 45.152,
	cols: 43,
	rows: 32,
	width: 3409,
	height: 2796,
}

const COLS = 43
const ROWS = 32

function readText(name) {
	return fs.readFileSync(path.join(DATA, name), "utf8").replace(/^\uFEFF/, "")
}

function readTsv(name) {
	const lines = readText(name).split(/\r?\n/).filter(line => line.trim() && !line.trim().startsWith("#"))
	const header = lines.shift().split("\t")
	return lines.map(line => {
		const cells = line.split("\t")
		const row = {}
		header.forEach((key, i) => { row[key.trim()] = (cells[i] || "").trim() })
		return row
	})
}

// Q,R（odd-q）→ 电子版格号：字母列（A..Z, AA..QQ）+ 两位行号
function label(q, r) {
	return String.fromCharCode(65 + (q % 26)).repeat(Math.floor(q / 26) + 1) + String(r + 1).padStart(2, "0")
}

function onBoard(q, r) {
	return q >= 0 && q < COLS && r >= 0 && r < ROWS - (1 - (q & 1))
}

// ---------------------------------------------------------------- 地图

const terrainRows = readTsv("TRCMapD-terrain.tsv")
const tiles = []
const tileByLabel = new Map()
const closedEdges = []

for (const row of terrainRows) {
	const labelText = row["格号"]
	if (!labelText) continue
	// 从格号反推 q,r：字母部分 → 列；数字 → 行
	const m = /^([A-Z]+)(\d{2})$/.exec(labelText)
	if (!m) throw new Error("非法格号: " + labelText)
	const q = (m[1].length - 1) * 26 + (m[1].charCodeAt(0) - 65)
	const r = parseInt(m[2], 10) - 1
	if (!onBoard(q, r)) throw new Error("越界格号: " + labelText)
	if (tileByLabel.has(labelText)) throw new Error("重复格号: " + labelText)

	const terrain = row["地形"] || ""
	const closed = (row["水域阻断邻格"] || "").split("、").map(s => s.trim()).filter(Boolean)
	const tile = { q, r, label: labelText, terrain, closed }
	tiles.push(tile)
	tileByLabel.set(labelText, tile)
}

// 覆盖校验
let expected = 0
for (let q = 0; q < COLS; q++)
	for (let r = 0; r < ROWS; r++)
		if (onBoard(q, r)) expected++
if (tiles.length !== expected)
	throw new Error("地形表格数 " + tiles.length + " 与棋盘 " + expected + " 不符")

// 水域阻断邻格 → 无向边（去重）
const closedSeen = new Set()
for (const tile of tiles) {
	for (const other of tile.closed) {
		if (!tileByLabel.has(other)) throw new Error("阻断邻格不存在: " + other)
		const pair = tile.label < other ? tile.label + "|" + other : other + "|" + tile.label
		if (closedSeen.has(pair)) continue
		closedSeen.add(pair)
		closedEdges.push({ a: tile.label, b: other })
	}
}

// 铁路连接
const railRows = readTsv("TRCMapD-rail-links.tsv")
const railSeen = new Set()
const railEdges = []
for (const row of railRows) {
	const a = row["起点"]
	const b = row["终点"]
	if (!a || !b) continue
	if (!tileByLabel.has(a) || !tileByLabel.has(b)) throw new Error("铁路连接引用非法格: " + a + " " + b)
	const pair = a < b ? a + "|" + b : b + "|" + a
	if (railSeen.has(pair)) continue
	railSeen.add(pair)
	railEdges.push({ a, b })
}
// 电子版 Terrain 构造函数里硬编码的额外连接
const EXTRA_RAIL = [["GG19", "HH21"]]
for (const [a, b] of EXTRA_RAIL) {
	const pair = a < b ? a + "|" + b : b + "|" + a
	if (railSeen.has(pair)) continue
	railSeen.add(pair)
	railEdges.push({ a, b })
}

// ---------------------------------------------------------------- 部署区

const zoneRows = readTsv("TRCMapD-setup.tsv")
const zones = zoneRows.map(row => {
	const name = row["部署区"]
	const staging = (row["NewGame 模板集结格"] || "").split(/\s+/).filter(Boolean)
	const allowed = (row["可部署陆格"] || "").split(/\s+/).filter(Boolean)
	for (const h of [...staging, ...allowed])
		if (!tileByLabel.has(h)) throw new Error("部署区引用非法格: " + name + " " + h)
	return { name, staging, allowed }
})

// ---------------------------------------------------------------- 初始布置

const setupGame = JSON.parse(readText("TrcSetup.Default.json"))
const setupPieces = setupGame.Pieces.map(piece => ({
	asset: piece.Asset,
	q: piece.Position.Q,
	r: piece.Position.R,
}))
const cityOwners = {}
for (const [hex, owner] of Object.entries(setupGame.CityOwners || {})) cityOwners[hex] = owner
for (const piece of setupPieces)
	if (!onBoard(piece.q, piece.r)) throw new Error("初始棋子越界: " + piece.asset)

// ---------------------------------------------------------------- 棋子索引

const counters = readText("TrcCounters.Index.txt").split(/\r?\n/).map(s => s.trim()).filter(Boolean)
const counterIndex = {}
counters.forEach((key, i) => { counterIndex[key] = i })

// 阵营目录（中文 → 英文 URL 友好目录）与图片路径映射
const CATEGORY_DIR = {
	"德国": "axis",
	"苏联": "soviet",
	"工人": "worker",
	"芬兰": "finland",
	"罗马尼亚": "romania",
	"匈牙利": "hungary",
	"意大利": "italy",
	"苏军游击队": "partisan",
	"注记": "mark",
}
const counterImages = {}
for (const key of counters) {
	const slash = key.indexOf("/")
	const category = key.slice(0, slash)
	const file = key.slice(slash + 1)
	counterImages[key] = "counters/" + (CATEGORY_DIR[category] || "misc") + "/" + file.replace(/\.svg$/, ".png")
}

// ---------------------------------------------------------------- 增援序列原文

const arrivalsText = readText("Trc.Arrivals.txt")

// ---------------------------------------------------------------- 输出

const data = {
	geometry: GEOMETRY,
	map: {
		tiles,
		rail: railEdges,
		closed: closedEdges,
	},
	zones,
	setup: { pieces: setupPieces, cityOwners },
	counters,
	counterIndex,
	counterImages,
	arrivalsText,
}

const mapJson = {
	image: "map.png",
	width: GEOMETRY.width,
	height: GEOMETRY.height,
	geometry: GEOMETRY,
	tiles: tiles.map(tile => ({
		q: tile.q,
		r: tile.r,
		label: tile.label,
		terrain: tile.terrain,
	})),
	rail: railEdges,
	closed: closedEdges,
}

fs.writeFileSync(path.join(ROOT, "root-data.js"), "module.exports = " + JSON.stringify(data, null, "\t") + "\n")
fs.writeFileSync(path.join(ROOT, "map.json"), JSON.stringify(mapJson) + "\n")
fs.writeFileSync(path.join(DATA, "counters.json"), JSON.stringify(counterImages, null, "\t") + "\n")

console.log("root-data.js / map.json 已生成")
console.log("  地形格:", tiles.length, " 水域阻断边:", closedEdges.length, " 铁路:", railEdges.length)
console.log("  部署区:", zones.length, " 初始棋子:", setupPieces.length, " 城市归属:", Object.keys(cityOwners).length)
console.log("  棋子资源:", counters.length, " 增援序列:", arrivalsText.split(/\r?\n/).length, "行")
