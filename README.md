# Programmable Graphing Scientific Calculator

A dependency-free web app for scientific calculations, multi-function graphing,
and small scripts - built around a real tokenizer/parser/interpreter (no
`eval`/`new Function` anywhere).

## Run locally

Open `index.html` in a browser, or serve the folder with a simple static server:

```bash
python -m http.server 8000
```

Then open http://localhost:8000.

## Architecture

- `js/engine.js` - lexer, recursive-descent parser, tree-walking interpreter,
  and the math function/constant library. Exposes `window.CalcEngine`.
- `js/graph.js` - interactive SVG multi-function plotter (pan/zoom/hover
  readout). Exposes `window.CalcGraph`.
- `js/app.js` - wires up the keypad, angle-mode/memory/history controls, the
  script runner and the grapher, and owns the one shared environment they
  all read from.

## Features

- **Expression evaluation**: full operator precedence, implicit multiplication
  (`2pi`, `3(4+5)`), factorial (`5!`, extended to non-integers via the gamma
  function), percent (`50%`), and a large function/constant library (`sin`,
  `cos`, `tan` and inverses, `sinh`/`cosh`/`tanh`, `log`/`ln`/`log2`, `sqrt`,
  `cbrt`, `nCr`, `nPr`, `gcd`, `lcm`, `min`/`max`/`sum`/`avg`, `mod`, `round`,
  `random`, `pi`, `e`, `tau`, `phi`, ...).
- **Calculus**: `derivative(expr, at[, h])` and `derivative2(expr, at[, h])`
  (numerical first/second derivative, central difference), and
  `integral(expr, a, b[, n])` (definite integral via Simpson's rule) - `expr`
  is written in terms of `x`. Because `at`/`a`/`b` are evaluated before `expr`
  is sampled, these compose with the grapher: `plot(derivative(sin(x), x))`
  graphs the derivative itself.
- **Series**: `sigma(expr, i, a, b[, step])` (summation) and
  `prod(expr, i, a, b[, step])` (product), where `expr` is written in terms of
  whatever bound variable name you pass as the second argument.
- **Statistics**: `mean`/`median`/`mode`/`range`/`sumsq` and both sample
  (`variance`, `stdev`) and population (`variancep`, `stdevp`) variance and
  standard deviation - all take any number of arguments, e.g. `stdev(2,4,4,4,5,5,7,9)`.
- **Number bases & bitwise ops**: hex/binary/octal literals (`0x1F`, `0b1010`,
  `0o17`), and `&` `|` `^^` `~` `<<` `>>` `>>>` (AND/OR/XOR/NOT/shift-left/
  shift-right/unsigned-shift-right), all matching standard 32-bit two's-
  complement semantics. `bin`/`oct`/`hex`/`dec` convert an integer to that
  base as text (sign-magnitude, full safe-integer range), `base(x, radix)` /
  `fromBase("FF", 16)` handle any base 2-36, and `popcount(x)` counts set
  bits. The result box also shows the current whole-number answer in
  BIN/OCT/HEX automatically.
- **Angle modes**: DEG / RAD / GRAD toggle affecting all trig functions.
- **2nd-function shift**: swaps `sin/cos/tan/log/ln/sqrt` for their
  inverse/complementary forms, `derivative`/`mean` for `derivative2`/`stdev`,
  and `&`/`|`/`^^` for `<<`/`>>`/`>>>`.
- **Memory**: MC / MR / M+ / M- / MS, backed by a live `M` variable.
- **History**: recent calculations are saved (localStorage) and clickable to
  re-run.
- **Programmable scripting**: variables, `if/else`, `while`, `for i in a..b`,
  user-defined `func`s with `return`, `print(...)`, `plot(expr[, xMin, xMax])`,
  `break`/`continue`, string labels, and comments (`#`). Variables and
  functions defined in a script are immediately usable in the calculator and
  grapher, since all three share one environment.
- **Grapher**: plot several comma-separated expressions at once, with
  auto-ranging, gridlines with tick labels, mouse-wheel zoom, click-and-drag
  panning, and a live coordinate readout on hover.

## Example script

```
let a = 2.5
b = a^2 + 3
print("b =", b)

func square(x) {
  return x^2
}
print("square(6) =", square(6))

for i in 1..5 {
  print(i, "-> ", square(i))
}

plot(sin(x) + 0.5)
```
