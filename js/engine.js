/*
 * Calculation engine: tokenizer, parser, interpreter and math library
 * for the programmable scientific calculator. No eval()/new Function()
 * is used anywhere - all expressions and scripts are parsed into an AST
 * and walked by the Interpreter below.
 */
(function (global) {
  'use strict';

  class CalcError extends Error {}

  // ------------------------------------------------------------------
  // Lexer
  // ------------------------------------------------------------------

  const KEYWORDS = new Set([
    'let', 'if', 'else', 'while', 'for', 'in', 'step', 'func', 'return',
    'print', 'plot', 'true', 'false', 'and', 'or', 'not', 'break', 'continue',
  ]);

  function isDigit(ch) { return ch >= '0' && ch <= '9'; }
  function isIdentStart(ch) { return /[A-Za-z_]/.test(ch); }
  function isIdentPart(ch) { return /[A-Za-z0-9_]/.test(ch); }

  function tokenize(source) {
    const tokens = [];
    const n = source.length;
    let i = 0;
    let line = 1;

    const simple = {
      '+': 'PLUS', '-': 'MINUS', '*': 'STAR', '/': 'SLASH', '%': 'PERCENT',
      '^': 'CARET', '!': 'BANG', '(': 'LPAREN', ')': 'RPAREN', '{': 'LBRACE',
      '}': 'RBRACE', ',': 'COMMA', '=': 'ASSIGN', '<': 'LT', '>': 'GT',
      '&': 'AMP', '|': 'PIPE', '~': 'TILDE',
    };

    let sawNewline = false;
    let tokenStart = 0;
    function push(type, value, atLine) {
      tokens.push({
        type, value, line: atLine !== undefined ? atLine : line,
        newlineBefore: sawNewline, start: tokenStart, end: i,
      });
      sawNewline = false;
    }

    while (i < n) {
      tokenStart = i;
      const ch = source[i];

      if (ch === '\n') { line += 1; sawNewline = true; i += 1; continue; }
      if (ch === ' ' || ch === '\t' || ch === '\r') { i += 1; continue; }
      if (ch === '#') { while (i < n && source[i] !== '\n') i += 1; continue; }

      if (ch === '0' && (source[i + 1] === 'x' || source[i + 1] === 'X') && /[0-9a-fA-F]/.test(source[i + 2] || '')) {
        i += 2;
        const start = i;
        while (i < n && /[0-9a-fA-F]/.test(source[i])) i += 1;
        push('NUMBER', parseInt(source.slice(start, i), 16));
        continue;
      }
      if (ch === '0' && (source[i + 1] === 'b' || source[i + 1] === 'B') && /[01]/.test(source[i + 2] || '')) {
        i += 2;
        const start = i;
        while (i < n && /[01]/.test(source[i])) i += 1;
        push('NUMBER', parseInt(source.slice(start, i), 2));
        continue;
      }
      if (ch === '0' && (source[i + 1] === 'o' || source[i + 1] === 'O') && /[0-7]/.test(source[i + 2] || '')) {
        i += 2;
        const start = i;
        while (i < n && /[0-7]/.test(source[i])) i += 1;
        push('NUMBER', parseInt(source.slice(start, i), 8));
        continue;
      }

      if (isDigit(ch) || (ch === '.' && isDigit(source[i + 1]))) {
        const start = i;
        while (i < n && isDigit(source[i])) i += 1;
        if (source[i] === '.' && isDigit(source[i + 1])) {
          i += 1;
          while (i < n && isDigit(source[i])) i += 1;
        }
        if ((source[i] === 'e' || source[i] === 'E') &&
          (isDigit(source[i + 1]) || ((source[i + 1] === '+' || source[i + 1] === '-') && isDigit(source[i + 2])))) {
          i += 1;
          if (source[i] === '+' || source[i] === '-') i += 1;
          while (i < n && isDigit(source[i])) i += 1;
        }
        push('NUMBER', parseFloat(source.slice(start, i)));
        continue;
      }

      if (isIdentStart(ch)) {
        const start = i;
        while (i < n && isIdentPart(source[i])) i += 1;
        const word = source.slice(start, i);
        if (KEYWORDS.has(word)) push(word.toUpperCase(), word);
        else push('IDENT', word);
        continue;
      }

      if (ch === '"') {
        const startLine = line;
        i += 1;
        let str = '';
        while (i < n && source[i] !== '"') {
          if (source[i] === '\\' && i + 1 < n) {
            const esc = source[i + 1];
            str += ({ n: '\n', t: '\t', '"': '"', '\\': '\\' })[esc] ?? esc;
            i += 2;
            continue;
          }
          if (source[i] === '\n') line += 1;
          str += source[i];
          i += 1;
        }
        if (i >= n) throw new CalcError(`Unterminated string literal on line ${startLine}`);
        i += 1;
        push('STRING', str, startLine);
        continue;
      }

      const three = source.slice(i, i + 3);
      if (three === '>>>') { push('USHR', three); i += 3; continue; }

      const two = source.slice(i, i + 2);
      if (two === '==') { push('EQEQ', two); i += 2; continue; }
      if (two === '!=') { push('NEQ', two); i += 2; continue; }
      if (two === '<=') { push('LE', two); i += 2; continue; }
      if (two === '>=') { push('GE', two); i += 2; continue; }
      if (two === '..') { push('RANGE', two); i += 2; continue; }
      if (two === '&&') { push('AND', 'and'); i += 2; continue; }
      if (two === '||') { push('OR', 'or'); i += 2; continue; }
      if (two === '^^') { push('BXOR', two); i += 2; continue; }
      if (two === '<<') { push('SHL', two); i += 2; continue; }
      if (two === '>>') { push('SHR', two); i += 2; continue; }

      if (simple[ch]) { push(simple[ch], ch); i += 1; continue; }

      throw new CalcError(`Unexpected character '${ch}' on line ${line}`);
    }

    push('EOF', null);
    return tokens;
  }

  // ------------------------------------------------------------------
  // Parser (recursive descent, precedence climbing)
  // ------------------------------------------------------------------

  class Parser {
    constructor(tokens, source = '') {
      this.tokens = tokens;
      this.source = source;
      this.pos = 0;
    }

    sliceSource(fromToken, toToken) {
      return this.source.slice(fromToken.start, toToken.end).trim();
    }

    peek(offset = 0) { return this.tokens[this.pos + offset]; }
    at(type) { return this.peek().type === type; }
    // Only true when the token also continues the current line - used to stop
    // a binary/postfix operator loop from swallowing the start of the next
    // newline-separated statement (this language has no semicolons).
    atContinuing(type) { return this.peek().type === type && !this.peek().newlineBefore; }
    advance() {
      const token = this.tokens[this.pos];
      if (this.pos < this.tokens.length - 1) this.pos += 1;
      return token;
    }

    expect(type, msg) {
      if (!this.at(type)) {
        const t = this.peek();
        throw new CalcError(msg || `Expected '${type}' but found '${t.value ?? t.type}' on line ${t.line}`);
      }
      return this.advance();
    }

    parseProgram() {
      const body = [];
      while (!this.at('EOF')) body.push(this.parseStatement());
      return { type: 'Program', body };
    }

    parseExpressionOnly() {
      const expr = this.parseExpression();
      if (!this.at('EOF')) {
        const t = this.peek();
        throw new CalcError(`Unexpected token '${t.value ?? t.type}'`);
      }
      return expr;
    }

    parseBlock() {
      this.expect('LBRACE');
      const body = [];
      while (!this.at('RBRACE')) {
        if (this.at('EOF')) throw new CalcError("Missing closing '}'");
        body.push(this.parseStatement());
      }
      this.expect('RBRACE');
      return body;
    }

    parseStatement() {
      if (this.at('LET')) return this.parseLet();
      if (this.at('IF')) return this.parseIf();
      if (this.at('WHILE')) return this.parseWhile();
      if (this.at('FOR')) return this.parseFor();
      if (this.at('FUNC')) return this.parseFunc();
      if (this.at('RETURN')) {
        this.advance();
        let value = null;
        if (!this.at('RBRACE') && !this.at('EOF')) value = this.parseExpression();
        return { type: 'Return', value };
      }
      if (this.at('PRINT')) return this.parsePrint();
      if (this.at('PLOT')) return this.parsePlot();
      if (this.at('BREAK')) { this.advance(); return { type: 'Break' }; }
      if (this.at('CONTINUE')) { this.advance(); return { type: 'Continue' }; }

      if (this.at('IDENT') && this.peek(1).type === 'ASSIGN') {
        const name = this.advance().value;
        this.advance();
        const value = this.parseExpression();
        return { type: 'Assign', name, value };
      }

      const expr = this.parseExpression();
      return { type: 'ExprStatement', expr };
    }

    parseLet() {
      this.advance();
      const name = this.expect('IDENT').value;
      this.expect('ASSIGN');
      const value = this.parseExpression();
      return { type: 'Let', name, value };
    }

    parseIf() {
      this.advance();
      const cond = this.parseExpression();
      const thenBranch = this.parseBlock();
      let elseBranch = null;
      if (this.at('ELSE')) {
        this.advance();
        elseBranch = this.at('IF') ? [this.parseIf()] : this.parseBlock();
      }
      return { type: 'If', cond, thenBranch, elseBranch };
    }

    parseWhile() {
      this.advance();
      const cond = this.parseExpression();
      const body = this.parseBlock();
      return { type: 'While', cond, body };
    }

    parseFor() {
      this.advance();
      const varName = this.expect('IDENT').value;
      this.expect('IN');
      const start = this.parseAdditive();
      this.expect('RANGE');
      const end = this.parseAdditive();
      let step = null;
      if (this.at('STEP')) { this.advance(); step = this.parseAdditive(); }
      const body = this.parseBlock();
      return { type: 'For', varName, start, end, step, body };
    }

    parseFunc() {
      this.advance();
      const name = this.expect('IDENT').value;
      this.expect('LPAREN');
      const params = [];
      if (!this.at('RPAREN')) {
        params.push(this.expect('IDENT').value);
        while (this.at('COMMA')) { this.advance(); params.push(this.expect('IDENT').value); }
      }
      this.expect('RPAREN');
      const body = this.parseBlock();
      return { type: 'FuncDef', name, params, body };
    }

    parsePrint() {
      this.advance();
      this.expect('LPAREN');
      const args = [];
      if (!this.at('RPAREN')) {
        args.push(this.parseExpression());
        while (this.at('COMMA')) { this.advance(); args.push(this.parseExpression()); }
      }
      this.expect('RPAREN');
      return { type: 'Print', args };
    }

    parsePlot() {
      this.advance();
      this.expect('LPAREN');
      const exprStartToken = this.peek();
      const expr = this.parseExpression();
      const exprText = this.sliceSource(exprStartToken, this.tokens[this.pos - 1]);
      let xMin = null;
      let xMax = null;
      if (this.at('COMMA')) {
        this.advance();
        xMin = this.parseExpression();
        this.expect('COMMA');
        xMax = this.parseExpression();
      }
      this.expect('RPAREN');
      return { type: 'Plot', expr, exprText, xMin, xMax };
    }

    parseExpression() { return this.parseOr(); }

    parseOr() {
      let left = this.parseAnd();
      while (this.atContinuing('OR')) { this.advance(); left = { type: 'Logical', op: 'or', left, right: this.parseAnd() }; }
      return left;
    }

    parseAnd() {
      let left = this.parseNot();
      while (this.atContinuing('AND')) { this.advance(); left = { type: 'Logical', op: 'and', left, right: this.parseNot() }; }
      return left;
    }

    parseNot() {
      if (this.at('NOT')) { this.advance(); return { type: 'Unary', op: 'not', operand: this.parseNot() }; }
      return this.parseEquality();
    }

    parseEquality() {
      let left = this.parseRelational();
      while (this.atContinuing('EQEQ') || this.atContinuing('NEQ')) {
        const op = this.advance().type === 'EQEQ' ? '==' : '!=';
        left = { type: 'Binary', op, left, right: this.parseRelational() };
      }
      return left;
    }

    parseRelational() {
      let left = this.parseBitOr();
      while (this.atContinuing('LT') || this.atContinuing('LE') || this.atContinuing('GT') || this.atContinuing('GE')) {
        const op = { LT: '<', LE: '<=', GT: '>', GE: '>=' }[this.advance().type];
        left = { type: 'Binary', op, left, right: this.parseBitOr() };
      }
      return left;
    }

    // Bitwise operators bind tighter than comparisons (Python's ordering,
    // not C's) so `flags & mask == expected` groups as `(flags & mask) ==
    // expected` - avoiding the classic C footgun where `==` outranks `&`.
    parseBitOr() {
      let left = this.parseBitXor();
      while (this.atContinuing('PIPE')) { this.advance(); left = { type: 'Binary', op: '|', left, right: this.parseBitXor() }; }
      return left;
    }

    parseBitXor() {
      let left = this.parseBitAnd();
      while (this.atContinuing('BXOR')) { this.advance(); left = { type: 'Binary', op: '^^', left, right: this.parseBitAnd() }; }
      return left;
    }

    parseBitAnd() {
      let left = this.parseShift();
      while (this.atContinuing('AMP')) { this.advance(); left = { type: 'Binary', op: '&', left, right: this.parseShift() }; }
      return left;
    }

    parseShift() {
      let left = this.parseAdditive();
      while (this.atContinuing('SHL') || this.atContinuing('SHR') || this.atContinuing('USHR')) {
        const op = { SHL: '<<', SHR: '>>', USHR: '>>>' }[this.advance().type];
        left = { type: 'Binary', op, left, right: this.parseAdditive() };
      }
      return left;
    }

    parseAdditive() {
      let left = this.parseMultiplicative();
      while (this.atContinuing('PLUS') || this.atContinuing('MINUS')) {
        const op = this.advance().type === 'PLUS' ? '+' : '-';
        left = { type: 'Binary', op, left, right: this.parseMultiplicative() };
      }
      return left;
    }

    parseMultiplicative() {
      let left = this.parseUnary();
      for (;;) {
        if (this.atContinuing('STAR') || this.atContinuing('SLASH')) {
          const op = this.advance().type === 'STAR' ? '*' : '/';
          left = { type: 'Binary', op, left, right: this.parseUnary() };
          continue;
        }
        if (this.startsImplicitFactor()) {
          left = { type: 'Binary', op: '*', left, right: this.parseUnary() };
          continue;
        }
        break;
      }
      return left;
    }

    startsImplicitFactor() {
      const t = this.peek();
      if (t.newlineBefore) return false;
      return t.type === 'NUMBER' || t.type === 'IDENT' || t.type === 'LPAREN';
    }

    parseUnary() {
      if (this.at('MINUS')) { this.advance(); return { type: 'Unary', op: '-', operand: this.parseUnary() }; }
      if (this.at('PLUS')) { this.advance(); return this.parseUnary(); }
      if (this.at('TILDE')) { this.advance(); return { type: 'Unary', op: '~', operand: this.parseUnary() }; }
      return this.parsePower();
    }

    parsePower() {
      const base = this.parsePostfix();
      if (this.atContinuing('CARET')) {
        this.advance();
        const exponent = this.parseUnary();
        return { type: 'Binary', op: '^', left: base, right: exponent };
      }
      return base;
    }

    parsePostfix() {
      let node = this.parsePrimary();
      for (;;) {
        if (this.atContinuing('BANG')) { this.advance(); node = { type: 'Postfix', op: '!', operand: node }; continue; }
        if (this.atContinuing('PERCENT')) { this.advance(); node = { type: 'Postfix', op: '%', operand: node }; continue; }
        break;
      }
      return node;
    }

    parsePrimary() {
      const t = this.peek();
      if (t.type === 'NUMBER') { this.advance(); return { type: 'Number', value: t.value }; }
      if (t.type === 'STRING') { this.advance(); return { type: 'String', value: t.value }; }
      if (t.type === 'TRUE') { this.advance(); return { type: 'Bool', value: true }; }
      if (t.type === 'FALSE') { this.advance(); return { type: 'Bool', value: false }; }
      if (t.type === 'LPAREN') {
        this.advance();
        const expr = this.parseExpression();
        this.expect('RPAREN');
        return { type: 'Group', expr };
      }
      if (t.type === 'IDENT') {
        this.advance();
        if (this.at('LPAREN')) {
          this.advance();
          const args = [];
          if (!this.at('RPAREN')) {
            args.push(this.parseExpression());
            while (this.at('COMMA')) { this.advance(); args.push(this.parseExpression()); }
          }
          this.expect('RPAREN');
          return { type: 'Call', name: t.value, args };
        }
        return { type: 'Ident', name: t.value };
      }
      throw new CalcError(`Unexpected token '${t.value ?? t.type}' on line ${t.line}`);
    }
  }

  // ------------------------------------------------------------------
  // Environment
  // ------------------------------------------------------------------

  class Environment {
    constructor(parent = null) {
      this.vars = new Map();
      this.parent = parent;
    }

    has(name) {
      let env = this;
      while (env) { if (env.vars.has(name)) return true; env = env.parent; }
      return false;
    }

    get(name) {
      let env = this;
      while (env) { if (env.vars.has(name)) return env.vars.get(name); env = env.parent; }
      throw new CalcError(`Undefined variable '${name}'`);
    }

    define(name, value) { this.vars.set(name, value); }

    set(name, value) {
      let env = this;
      while (env) { if (env.vars.has(name)) { env.vars.set(name, value); return; } env = env.parent; }
      this.vars.set(name, value);
    }
  }

  // ------------------------------------------------------------------
  // Math library
  // ------------------------------------------------------------------

  const MathLib = {
    constants: {
      pi: Math.PI,
      e: Math.E,
      tau: Math.PI * 2,
      phi: (1 + Math.sqrt(5)) / 2,
      inf: Infinity,
    },

    toRadians(value, mode) {
      if (mode === 'DEG') return (value * Math.PI) / 180;
      if (mode === 'GRAD') return (value * Math.PI) / 200;
      return value;
    },

    fromRadians(value, mode) {
      if (mode === 'DEG') return (value * 180) / Math.PI;
      if (mode === 'GRAD') return (value * 200) / Math.PI;
      return value;
    },

    gamma(x) {
      const g = 7;
      const p = [
        0.99999999999980993, 676.5203681218851, -1259.1392167224028,
        771.32342877765313, -176.61502916214059, 12.507343278686905,
        -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7,
      ];
      if (x < 0.5) return Math.PI / (Math.sin(Math.PI * x) * MathLib.gamma(1 - x));
      const xm = x - 1;
      let a = p[0];
      const t = xm + g + 0.5;
      for (let i = 1; i < g + 2; i += 1) a += p[i] / (xm + i);
      return Math.sqrt(2 * Math.PI) * (t ** (xm + 0.5)) * Math.exp(-t) * a;
    },

    factorial(n) {
      if (Number.isInteger(n)) {
        if (n < 0) throw new CalcError('Factorial is undefined for negative integers');
        if (n > 170) return Infinity;
        let result = 1;
        for (let i = 2; i <= n; i += 1) result *= i;
        return result;
      }
      return MathLib.gamma(n + 1);
    },

    gcd(a, b) {
      a = Math.abs(Math.round(a));
      b = Math.abs(Math.round(b));
      while (b) { const t = b; b = a % b; a = t; }
      return a;
    },

    lcm(a, b) {
      if (a === 0 || b === 0) return 0;
      return Math.abs(a * b) / MathLib.gcd(a, b);
    },

    nCr(n, r) {
      if (r < 0 || r > n) return 0;
      return Math.round(MathLib.factorial(n) / (MathLib.factorial(r) * MathLib.factorial(n - r)));
    },

    nPr(n, r) {
      if (r < 0 || r > n) return 0;
      return Math.round(MathLib.factorial(n) / MathLib.factorial(n - r));
    },

    median(values) {
      const sorted = [...values].sort((a, b) => a - b);
      const mid = Math.floor(sorted.length / 2);
      return sorted.length % 2 !== 0 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
    },

    mode(values) {
      const counts = new Map();
      values.forEach((v) => counts.set(v, (counts.get(v) || 0) + 1));
      let best = values[0];
      let bestCount = 0;
      counts.forEach((count, v) => { if (count > bestCount) { bestCount = count; best = v; } });
      return best;
    },

    variance(values, population) {
      const n = values.length;
      const mean = values.reduce((a, b) => a + b, 0) / n;
      const sq = values.reduce((a, v) => a + (v - mean) ** 2, 0);
      return sq / (population ? n : n - 1);
    },

    // Base-conversion functions work on the full safe-integer range using
    // sign-magnitude (a leading '-'), unlike the bitwise operators below
    // which follow JS/C 32-bit two's-complement semantics.
    requireSafeInt(v, fnName) {
      if (!Number.isInteger(v)) throw new CalcError(`${fnName}() requires an integer argument`);
      if (Math.abs(v) > Number.MAX_SAFE_INTEGER) throw new CalcError(`${fnName}() argument is too large`);
      return v;
    },

    toBaseString(v, radix, prefix, fnName) {
      const n = MathLib.requireSafeInt(v, fnName);
      const sign = n < 0 ? '-' : '';
      const digits = Math.abs(n).toString(radix);
      return `${sign}${prefix}${radix === 16 ? digits.toUpperCase() : digits}`;
    },

    checkArity(name, args, count) {
      if (args.length !== count) throw new CalcError(`${name}() expects ${count} argument(s), got ${args.length}`);
    },

    call(name, args, angleMode) {
      const trig = { sin: Math.sin, cos: Math.cos, tan: Math.tan };
      const invTrig = { asin: Math.asin, acos: Math.acos, atan: Math.atan };

      if (trig[name]) { MathLib.checkArity(name, args, 1); return trig[name](MathLib.toRadians(args[0], angleMode)); }
      if (invTrig[name]) {
        MathLib.checkArity(name, args, 1);
        if ((name === 'asin' || name === 'acos') && (args[0] < -1 || args[0] > 1)) {
          throw new CalcError(`${name}() domain is [-1, 1]`);
        }
        return MathLib.fromRadians(invTrig[name](args[0]), angleMode);
      }

      switch (name) {
        case 'sinh': return Math.sinh(args[0]);
        case 'cosh': return Math.cosh(args[0]);
        case 'tanh': return Math.tanh(args[0]);
        case 'asinh': return Math.asinh(args[0]);
        case 'acosh': return Math.acosh(args[0]);
        case 'atanh': return Math.atanh(args[0]);
        case 'atan2': MathLib.checkArity(name, args, 2); return MathLib.fromRadians(Math.atan2(args[0], args[1]), angleMode);
        case 'sqrt': if (args[0] < 0) throw new CalcError('sqrt() of a negative number'); return Math.sqrt(args[0]);
        case 'cbrt': return Math.cbrt(args[0]);
        case 'exp': return Math.exp(args[0]);
        case 'log':
        case 'log10': if (args[0] <= 0) throw new CalcError('log() of a non-positive number'); return Math.log10(args[0]);
        case 'ln': if (args[0] <= 0) throw new CalcError('ln() of a non-positive number'); return Math.log(args[0]);
        case 'log2': if (args[0] <= 0) throw new CalcError('log2() of a non-positive number'); return Math.log2(args[0]);
        case 'logb':
          MathLib.checkArity(name, args, 2);
          if (args[0] <= 0 || args[1] <= 0 || args[1] === 1) throw new CalcError('logb() requires a positive value and a positive base != 1');
          return Math.log(args[0]) / Math.log(args[1]);
        case 'abs': return Math.abs(args[0]);
        case 'floor': return Math.floor(args[0]);
        case 'ceil': return Math.ceil(args[0]);
        case 'round': return args.length > 1 ? Number(args[0].toFixed(args[1])) : Math.round(args[0]);
        case 'trunc': return Math.trunc(args[0]);
        case 'sign': return Math.sign(args[0]);
        case 'pow': MathLib.checkArity(name, args, 2); return args[0] ** args[1];
        case 'mod':
          MathLib.checkArity(name, args, 2);
          if (args[1] === 0) throw new CalcError('mod() by zero');
          return args[0] - args[1] * Math.floor(args[0] / args[1]);
        case 'min': if (!args.length) throw new CalcError('min() needs at least one argument'); return Math.min(...args);
        case 'max': if (!args.length) throw new CalcError('max() needs at least one argument'); return Math.max(...args);
        case 'sum': return args.reduce((a, b) => a + b, 0);
        case 'sumsq': return args.reduce((a, v) => a + v * v, 0);
        case 'avg':
        case 'mean': if (!args.length) throw new CalcError('avg() needs at least one argument'); return args.reduce((a, b) => a + b, 0) / args.length;
        case 'median': if (!args.length) throw new CalcError('median() needs at least one argument'); return MathLib.median(args);
        case 'mode': if (!args.length) throw new CalcError('mode() needs at least one argument'); return MathLib.mode(args);
        case 'range': if (!args.length) throw new CalcError('range() needs at least one argument'); return Math.max(...args) - Math.min(...args);
        case 'variance':
        case 'variances':
          if (args.length < 2) throw new CalcError('variance() needs at least 2 values (use variancep() for a single population)');
          return MathLib.variance(args, false);
        case 'variancep':
          if (!args.length) throw new CalcError('variancep() needs at least one value');
          return MathLib.variance(args, true);
        case 'stdev':
        case 'stdevs':
          if (args.length < 2) throw new CalcError('stdev() needs at least 2 values (use stdevp() for a single population)');
          return Math.sqrt(MathLib.variance(args, false));
        case 'stdevp':
          if (!args.length) throw new CalcError('stdevp() needs at least one value');
          return Math.sqrt(MathLib.variance(args, true));
        case 'gcd': MathLib.checkArity(name, args, 2); return MathLib.gcd(args[0], args[1]);
        case 'lcm': MathLib.checkArity(name, args, 2); return MathLib.lcm(args[0], args[1]);
        case 'nCr': case 'ncr': MathLib.checkArity('nCr', args, 2); return MathLib.nCr(args[0], args[1]);
        case 'nPr': case 'npr': MathLib.checkArity('nPr', args, 2); return MathLib.nPr(args[0], args[1]);
        case 'fact':
        case 'factorial': return MathLib.factorial(args[0]);
        case 'random':
        case 'rand':
          if (args.length === 2) return args[0] + Math.random() * (args[1] - args[0]);
          return Math.random();
        case 'deg': return (args[0] * 180) / Math.PI;
        case 'rad': return (args[0] * Math.PI) / 180;

        case 'bin': MathLib.checkArity(name, args, 1); return MathLib.toBaseString(args[0], 2, '0b', 'bin');
        case 'oct': MathLib.checkArity(name, args, 1); return MathLib.toBaseString(args[0], 8, '0o', 'oct');
        case 'hex': MathLib.checkArity(name, args, 1); return MathLib.toBaseString(args[0], 16, '0x', 'hex');
        case 'dec': MathLib.checkArity(name, args, 1); return String(MathLib.requireSafeInt(args[0], 'dec'));
        case 'base': {
          MathLib.checkArity(name, args, 2);
          const radix = Math.round(args[1]);
          if (radix < 2 || radix > 36) throw new CalcError('base() radix must be between 2 and 36');
          return MathLib.toBaseString(args[0], radix, '', 'base');
        }
        case 'fromBase': {
          MathLib.checkArity(name, args, 2);
          if (typeof args[0] !== 'string') throw new CalcError('fromBase() expects a string as its first argument, e.g. fromBase("FF", 16)');
          const radix = Math.round(args[1]);
          if (radix < 2 || radix > 36) throw new CalcError('fromBase() radix must be between 2 and 36');
          const cleaned = args[0].trim().replace(/^0[xXoObB]/, '');
          const value = parseInt(cleaned, radix);
          if (Number.isNaN(value)) throw new CalcError(`"${args[0]}" is not a valid base-${radix} number`);
          return value;
        }
        case 'popcount': {
          MathLib.checkArity(name, args, 1);
          let v = MathLib.requireSafeInt(args[0], 'popcount') >>> 0;
          let count = 0;
          while (v) { count += v & 1; v >>>= 1; }
          return count;
        }
        case 'idiv':
          MathLib.checkArity(name, args, 2);
          if (args[1] === 0) throw new CalcError('idiv() by zero');
          return Math.trunc(args[0] / args[1]);

        default: throw new CalcError(`Unknown function '${name}'`);
      }
    },
  };

  function truthy(v) {
    if (typeof v === 'boolean') return v;
    if (typeof v === 'string') return v.length > 0;
    return v !== 0;
  }

  function stringify(v) {
    if (typeof v === 'string') return v;
    return global.CalcEngine.formatNumber(v);
  }

  // ------------------------------------------------------------------
  // Calculus / series functions that need their first argument(s) kept as
  // unevaluated syntax (so they can be re-evaluated many times with a bound
  // variable) rather than the usual eager, evaluate-once function-call
  // arguments. Looked up by name in Interpreter.callFunction before the
  // normal eager-argument path.
  // ------------------------------------------------------------------

  const MAX_SERIES_TERMS = 200000;

  function requireIdentName(node, fnName, position) {
    if (!node || node.type !== 'Ident') {
      throw new CalcError(`${fnName}() expects a variable name as argument ${position}`);
    }
    return node.name;
  }

  const LAZY_FUNCTIONS = {
    derivative(interp, argNodes, env) {
      if (argNodes.length < 2 || argNodes.length > 3) throw new CalcError('derivative(expr, at[, h]) expects 2 or 3 arguments');
      const at = interp.evalExpr(argNodes[1], env);
      const h = argNodes[2] ? interp.evalExpr(argNodes[2], env) : Math.max(Math.abs(at), 1) * 1e-6;
      const child = new Environment(env);
      const f = (xv) => { child.define('x', xv); return interp.evalExpr(argNodes[0], child); };
      return (f(at + h) - f(at - h)) / (2 * h);
    },

    derivative2(interp, argNodes, env) {
      if (argNodes.length < 2 || argNodes.length > 3) throw new CalcError('derivative2(expr, at[, h]) expects 2 or 3 arguments');
      const at = interp.evalExpr(argNodes[1], env);
      const h = argNodes[2] ? interp.evalExpr(argNodes[2], env) : Math.max(Math.abs(at), 1) * 1e-4;
      const child = new Environment(env);
      const f = (xv) => { child.define('x', xv); return interp.evalExpr(argNodes[0], child); };
      return (f(at + h) - 2 * f(at) + f(at - h)) / (h * h);
    },

    integral(interp, argNodes, env) {
      if (argNodes.length < 3 || argNodes.length > 4) throw new CalcError('integral(expr, a, b[, n]) expects 3 or 4 arguments');
      const a = interp.evalExpr(argNodes[1], env);
      const b = interp.evalExpr(argNodes[2], env);
      let n = argNodes[3] ? Math.round(interp.evalExpr(argNodes[3], env)) : 200;
      if (n < 2) n = 2;
      if (n > MAX_SERIES_TERMS) n = MAX_SERIES_TERMS;
      if (n % 2 !== 0) n += 1; // Simpson's rule needs an even number of intervals
      if (a === b) return 0;
      const child = new Environment(env);
      const f = (xv) => { child.define('x', xv); return interp.evalExpr(argNodes[0], child); };
      const h = (b - a) / n;
      let total = f(a) + f(b);
      for (let k = 1; k < n; k += 1) total += f(a + k * h) * (k % 2 === 0 ? 2 : 4);
      return (h / 3) * total;
    },

    sigma(interp, argNodes, env) {
      if (argNodes.length < 4 || argNodes.length > 5) throw new CalcError('sigma(expr, i, a, b[, step]) expects 4 or 5 arguments');
      const varName = requireIdentName(argNodes[1], 'sigma', 2);
      const a = interp.evalExpr(argNodes[2], env);
      const b = interp.evalExpr(argNodes[3], env);
      const step = argNodes[4] ? interp.evalExpr(argNodes[4], env) : (a <= b ? 1 : -1);
      if (step === 0) throw new CalcError('sigma() step cannot be 0');
      if (Math.floor(Math.abs((b - a) / step)) + 1 > MAX_SERIES_TERMS) throw new CalcError(`sigma() range is too large (more than ${MAX_SERIES_TERMS} terms)`);
      const child = new Environment(env);
      let total = 0;
      for (let v = a; step > 0 ? v <= b : v >= b; v += step) {
        child.define(varName, v);
        total += interp.evalExpr(argNodes[0], child);
      }
      return total;
    },

    prod(interp, argNodes, env) {
      if (argNodes.length < 4 || argNodes.length > 5) throw new CalcError('prod(expr, i, a, b[, step]) expects 4 or 5 arguments');
      const varName = requireIdentName(argNodes[1], 'prod', 2);
      const a = interp.evalExpr(argNodes[2], env);
      const b = interp.evalExpr(argNodes[3], env);
      const step = argNodes[4] ? interp.evalExpr(argNodes[4], env) : (a <= b ? 1 : -1);
      if (step === 0) throw new CalcError('prod() step cannot be 0');
      if (Math.floor(Math.abs((b - a) / step)) + 1 > MAX_SERIES_TERMS) throw new CalcError(`prod() range is too large (more than ${MAX_SERIES_TERMS} terms)`);
      const child = new Environment(env);
      let total = 1;
      for (let v = a; step > 0 ? v <= b : v >= b; v += step) {
        child.define(varName, v);
        total *= interp.evalExpr(argNodes[0], child);
      }
      return total;
    },
  };

  // ------------------------------------------------------------------
  // Interpreter
  // ------------------------------------------------------------------

  class BreakSignal {}
  class ContinueSignal {}
  class ReturnSignal { constructor(value) { this.value = value; } }

  class Interpreter {
    constructor(env, functions, options = {}) {
      this.env = env;
      this.globalEnv = env;
      this.functions = functions;
      this.angleMode = options.angleMode || 'RAD';
      this.output = [];
      this.effects = [];
      this.error = null;
      this.maxSteps = options.maxSteps || 400000;
      this.steps = 0;
    }

    tick() {
      this.steps += 1;
      if (this.steps > this.maxSteps) throw new CalcError('Script exceeded the maximum step count (possible infinite loop)');
    }

    run(program) {
      try {
        for (const stmt of program.body) this.execStatement(stmt, this.env);
      } catch (signal) {
        if (signal instanceof ReturnSignal) {
          // top-level return simply stops the script
        } else if (signal instanceof BreakSignal) {
          this.error = "'break' used outside of a loop";
        } else if (signal instanceof ContinueSignal) {
          this.error = "'continue' used outside of a loop";
        } else {
          this.error = (signal && signal.message) || String(signal);
        }
      }
      return { output: this.output, effects: this.effects, error: this.error };
    }

    execBlock(statements, env) {
      for (const stmt of statements) this.execStatement(stmt, env);
    }

    formatValue(value) { return typeof value === 'string' ? value : global.CalcEngine.formatNumber(value); }

    execStatement(node, env) {
      this.tick();
      switch (node.type) {
        case 'Let': env.define(node.name, this.evalExpr(node.value, env)); return;
        case 'Assign': env.set(node.name, this.evalExpr(node.value, env)); return;
        case 'ExprStatement': {
          const value = this.evalExpr(node.expr, env);
          env.set('ans', value);
          this.output.push(this.formatValue(value));
          return;
        }
        case 'Print': {
          const parts = node.args.map((a) => this.formatValue(this.evalExpr(a, env)));
          this.output.push(parts.join(' '));
          return;
        }
        case 'Plot': {
          const xMin = node.xMin !== null ? this.evalExpr(node.xMin, env) : undefined;
          const xMax = node.xMax !== null ? this.evalExpr(node.xMax, env) : undefined;
          this.effects.push({ type: 'plot', expr: node.exprText, xMin, xMax, env });
          this.output.push('Plotted expression');
          return;
        }
        case 'If':
          if (truthy(this.evalExpr(node.cond, env))) this.execBlock(node.thenBranch, env);
          else if (node.elseBranch) this.execBlock(node.elseBranch, env);
          return;
        case 'While':
          while (truthy(this.evalExpr(node.cond, env))) {
            this.tick();
            try { this.execBlock(node.body, env); } catch (signal) {
              if (signal instanceof BreakSignal) break;
              if (signal instanceof ContinueSignal) continue;
              throw signal;
            }
          }
          return;
        case 'For': {
          const start = this.evalExpr(node.start, env);
          const end = this.evalExpr(node.end, env);
          const step = node.step !== null ? this.evalExpr(node.step, env) : (start <= end ? 1 : -1);
          if (step === 0) throw new CalcError('for-loop step cannot be 0');
          const cond = (i) => (step > 0 ? i <= end : i >= end);
          for (let i = start; cond(i); i += step) {
            this.tick();
            env.define(node.varName, i);
            try { this.execBlock(node.body, env); } catch (signal) {
              if (signal instanceof BreakSignal) break;
              if (signal instanceof ContinueSignal) continue;
              throw signal;
            }
          }
          return;
        }
        case 'FuncDef': this.functions.set(node.name, { params: node.params, body: node.body }); return;
        case 'Return': throw new ReturnSignal(node.value !== null ? this.evalExpr(node.value, env) : 0);
        case 'Break': throw new BreakSignal();
        case 'Continue': throw new ContinueSignal();
        default: throw new CalcError(`Unknown statement type '${node.type}'`);
      }
    }

    evalExpr(node, env) {
      switch (node.type) {
        case 'Number': return node.value;
        case 'String': return node.value;
        case 'Bool': return node.value;
        case 'Group': return this.evalExpr(node.expr, env);
        case 'Ident': {
          if (env.has(node.name)) return env.get(node.name);
          if (Object.prototype.hasOwnProperty.call(MathLib.constants, node.name)) return MathLib.constants[node.name];
          throw new CalcError(`Undefined variable '${node.name}'`);
        }
        case 'Unary': {
          const v = this.evalExpr(node.operand, env);
          if (node.op === '-') return -v;
          if (node.op === 'not') return truthy(v) ? 0 : 1;
          if (node.op === '~') return ~v;
          throw new CalcError(`Unknown unary operator '${node.op}'`);
        }
        case 'Postfix': {
          const v = this.evalExpr(node.operand, env);
          if (node.op === '!') return MathLib.factorial(v);
          if (node.op === '%') return v / 100;
          throw new CalcError(`Unknown postfix operator '${node.op}'`);
        }
        case 'Logical': {
          const l = this.evalExpr(node.left, env);
          if (node.op === 'and') return truthy(l) && truthy(this.evalExpr(node.right, env)) ? 1 : 0;
          if (node.op === 'or') return truthy(l) || truthy(this.evalExpr(node.right, env)) ? 1 : 0;
          throw new CalcError(`Unknown logical operator '${node.op}'`);
        }
        case 'Binary': {
          const l = this.evalExpr(node.left, env);
          const r = this.evalExpr(node.right, env);
          switch (node.op) {
            case '+':
              if (typeof l === 'string' || typeof r === 'string') return stringify(l) + stringify(r);
              return l + r;
            case '-': return l - r;
            case '*': return l * r;
            case '/': if (r === 0) throw new CalcError('Division by zero'); return l / r;
            case '^': return l ** r;
            case '==': return l === r ? 1 : 0;
            case '!=': return l !== r ? 1 : 0;
            case '<': return l < r ? 1 : 0;
            case '<=': return l <= r ? 1 : 0;
            case '>': return l > r ? 1 : 0;
            case '>=': return l >= r ? 1 : 0;
            case '&': return l & r;
            case '|': return l | r;
            case '^^': return l ^ r;
            case '<<': return l << r;
            case '>>': return l >> r;
            case '>>>': return l >>> r;
            default: throw new CalcError(`Unknown operator '${node.op}'`);
          }
        }
        case 'Call': return this.callFunction(node.name, node.args, env);
        default: throw new CalcError(`Unknown expression node '${node.type}'`);
      }
    }

    callFunction(name, argNodes, env) {
      if (this.functions.has(name)) {
        const fn = this.functions.get(name);
        if (argNodes.length !== fn.params.length) {
          throw new CalcError(`Function '${name}' expects ${fn.params.length} argument(s), got ${argNodes.length}`);
        }
        const callEnv = new Environment(this.globalEnv);
        fn.params.forEach((p, idx) => callEnv.define(p, this.evalExpr(argNodes[idx], env)));
        try {
          this.execBlock(fn.body, callEnv);
        } catch (signal) {
          if (signal instanceof ReturnSignal) return signal.value;
          throw signal;
        }
        return 0;
      }
      if (Object.prototype.hasOwnProperty.call(LAZY_FUNCTIONS, name)) {
        return LAZY_FUNCTIONS[name](this, argNodes, env);
      }
      const args = argNodes.map((a) => this.evalExpr(a, env));
      return MathLib.call(name, args, this.angleMode);
    }
  }

  // ------------------------------------------------------------------
  // Public helpers
  // ------------------------------------------------------------------

  function evaluateExpression(source, env, functions, angleMode) {
    if (!source || !source.trim()) return 0;
    const tokens = tokenize(source);
    const parser = new Parser(tokens);
    const ast = parser.parseExpressionOnly();
    const interp = new Interpreter(env, functions, { angleMode });
    const value = interp.evalExpr(ast, env);
    if (typeof value === 'number' && !Number.isFinite(value) && Number.isNaN(value)) {
      throw new CalcError('Expression produced an invalid result');
    }
    return value;
  }

  function runProgram(source, env, functions, angleMode, options) {
    let program;
    try {
      const tokens = tokenize(source);
      program = new Parser(tokens, source).parseProgram();
    } catch (error) {
      return { output: [], effects: [], error: error.message || String(error) };
    }
    const interp = new Interpreter(env, functions, Object.assign({ angleMode }, options));
    return interp.run(program);
  }

  function formatNumber(value) {
    if (typeof value === 'boolean') return value ? 'true' : 'false';
    if (typeof value !== 'number' || Number.isNaN(value)) return 'undefined';
    if (!Number.isFinite(value)) return value > 0 ? 'Infinity' : '-Infinity';
    if (Object.is(value, -0)) value = 0;
    const abs = Math.abs(value);
    if (abs !== 0 && (abs < 1e-9 || abs >= 1e15)) {
      return value.toExponential(8).replace(/\.?0+e/, 'e');
    }
    const rounded = parseFloat(value.toPrecision(12));
    return rounded.toString();
  }

  function formatValue(value) {
    return typeof value === 'string' ? value : formatNumber(value);
  }

  global.CalcEngine = {
    tokenize,
    Parser,
    Environment,
    Interpreter,
    MathLib,
    truthy,
    evaluateExpression,
    runProgram,
    formatNumber,
    formatValue,
    CalcError,
  };
})(window);
