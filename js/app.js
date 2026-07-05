(function () {
  'use strict';

  const { CalcEngine, CalcGraph } = window;

  const expressionInput = document.getElementById('expression');
  const resultBox = document.getElementById('result');
  const baseView = document.getElementById('baseView');
  const keypad = document.getElementById('keypad');
  const secondToggle = document.getElementById('secondToggle');
  const angleModeGroup = document.getElementById('angleModeGroup');
  const memoryValueEl = document.getElementById('memoryValue');
  const historyList = document.getElementById('historyList');
  const clearHistoryBtn = document.getElementById('clearHistory');

  const graphExpression = document.getElementById('graphExpression');
  const xMinInput = document.getElementById('xMin');
  const xMaxInput = document.getElementById('xMax');
  const graphButton = document.getElementById('graphButton');
  const zoomInBtn = document.getElementById('zoomIn');
  const zoomOutBtn = document.getElementById('zoomOut');
  const resetZoomBtn = document.getElementById('resetZoom');
  const graphSvg = document.getElementById('graphSvg');
  const graphReadout = document.getElementById('graphReadout');

  const programInput = document.getElementById('programInput');
  const programOutput = document.getElementById('programOutput');
  const runProgramButton = document.getElementById('runProgram');
  const clearProgramButton = document.getElementById('clearProgram');
  const resetEnvButton = document.getElementById('resetEnv');

  // ------------------------------------------------------------------
  // Shared state: one environment/function table used by the keypad,
  // the script runner and the grapher, so scripts can define variables
  // and functions that are immediately usable everywhere else.
  // ------------------------------------------------------------------

  const STORAGE_KEYS = {
    angleMode: 'calc.angleMode',
    memory: 'calc.memory',
    history: 'calc.history',
    program: 'calc.program',
  };

  let globalEnv = new CalcEngine.Environment();
  let globalFunctions = new Map();
  let angleMode = localStorage.getItem(STORAGE_KEYS.angleMode) || 'RAD';
  let memoryValue = parseFloat(localStorage.getItem(STORAGE_KEYS.memory)) || 0;
  let secondActive = false;
  let history = [];

  try {
    const stored = JSON.parse(localStorage.getItem(STORAGE_KEYS.history) || '[]');
    if (Array.isArray(stored)) history = stored.slice(0, 50);
  } catch (error) {
    history = [];
  }

  globalEnv.define('ans', 0);
  globalEnv.define('M', memoryValue);

  function persistHistory() {
    localStorage.setItem(STORAGE_KEYS.history, JSON.stringify(history.slice(0, 50)));
  }

  function persistMemory() {
    localStorage.setItem(STORAGE_KEYS.memory, String(memoryValue));
  }

  // ------------------------------------------------------------------
  // Keypad
  // ------------------------------------------------------------------

  const SECONDARY_MAP = {
    'sin(': 'asin(',
    'cos(': 'acos(',
    'tan(': 'atan(',
    'log(': '10^(',
    'ln(': 'e^(',
    'sqrt(': 'cbrt(',
    'derivative(': 'derivative2(',
    'mean(': 'stdev(',
    '&': '<<',
    '|': '>>',
    '^^': '>>>',
    'hex(': 'dec(',
    'bin(': 'popcount(',
    'oct(': 'base(',
  };

  const KEYPAD_ROWS = [
    [{ label: '(', insert: '(' }, { label: ')', insert: ')' }, { label: '%', insert: '%' }, { label: '^', insert: '^' }],
    [{ label: 'sin', insert: 'sin(' }, { label: 'cos', insert: 'cos(' }, { label: 'tan', insert: 'tan(' }, { label: 'π', insert: 'pi' }],
    [{ label: 'log', insert: 'log(' }, { label: 'ln', insert: 'ln(' }, { label: '√', insert: 'sqrt(' }, { label: 'e', insert: 'e' }],
    [{ label: 'x²', insert: '^2' }, { label: 'n!', insert: '!' }, { label: '1/x', insert: '1/(' }, { label: '|x|', insert: 'abs(' }],
    [{ label: '7', insert: '7' }, { label: '8', insert: '8' }, { label: '9', insert: '9' }, { label: '÷', insert: '/' }],
    [{ label: '4', insert: '4' }, { label: '5', insert: '5' }, { label: '6', insert: '6' }, { label: '×', insert: '*' }],
    [{ label: '1', insert: '1' }, { label: '2', insert: '2' }, { label: '3', insert: '3' }, { label: '−', insert: '-' }],
    [{ label: '0', insert: '0' }, { label: '.', insert: '.' }, { label: 'Ans', insert: 'ans' }, { label: '+', insert: '+' }],
    [{ label: 'nCr', insert: 'nCr(' }, { label: 'nPr', insert: 'nPr(' }, { label: 'EE', insert: 'e' }, { label: 'mod', insert: 'mod(' }],
    [{ label: 'd/dx', insert: 'derivative(' }, { label: '∫', insert: 'integral(' }, { label: 'Σ', insert: 'sigma(' }, { label: 'mean', insert: 'mean(' }],
    [{ label: 'AND', insert: '&' }, { label: 'OR', insert: '|' }, { label: 'XOR', insert: '^^' }, { label: 'NOT', insert: '~' }],
    [{ label: 'hex', insert: 'hex(' }, { label: 'bin', insert: 'bin(' }, { label: 'oct', insert: 'oct(' }, { label: 'idiv', insert: 'idiv(' }],
  ];

  function createKeypad() {
    keypad.innerHTML = '';
    KEYPAD_ROWS.forEach((row) => {
      row.forEach((cell) => {
        const button = document.createElement('button');
        let insertValue = cell.insert;
        let label = cell.label;
        if (secondActive && SECONDARY_MAP[cell.insert]) {
          insertValue = SECONDARY_MAP[cell.insert];
          label = insertValue.replace(/\($/, '');
        }
        button.type = 'button';
        button.textContent = label;
        if (/^[a-zA-Z]/.test(insertValue)) button.classList.add('func');
        button.addEventListener('click', () => insertAtCursor(insertValue));
        keypad.appendChild(button);
      });
    });
  }

  function insertAtCursor(text) {
    const start = expressionInput.selectionStart ?? expressionInput.value.length;
    const end = expressionInput.selectionEnd ?? expressionInput.value.length;
    const current = expressionInput.value;
    expressionInput.value = current.slice(0, start) + text + current.slice(end);
    const caret = start + text.length;
    expressionInput.focus();
    expressionInput.setSelectionRange(caret, caret);
  }

  function clearExpression() {
    expressionInput.value = '';
    resultBox.textContent = '0';
    resultBox.classList.remove('result-error');
    updateBaseView(0);
    expressionInput.focus();
  }

  // ------------------------------------------------------------------
  // Evaluation
  // ------------------------------------------------------------------

  function updateBaseView(value) {
    if (typeof value !== 'number' || !Number.isInteger(value) || Math.abs(value) > Number.MAX_SAFE_INTEGER) {
      baseView.textContent = '';
      return;
    }
    try {
      const bin = CalcEngine.MathLib.call('bin', [value]);
      const oct = CalcEngine.MathLib.call('oct', [value]);
      const hex = CalcEngine.MathLib.call('hex', [value]);
      baseView.textContent = `BIN ${bin}   OCT ${oct}   HEX ${hex}`;
    } catch (error) {
      baseView.textContent = '';
    }
  }

  function evaluateCurrent() {
    const source = expressionInput.value;
    try {
      const value = CalcEngine.evaluateExpression(source || '0', globalEnv, globalFunctions, angleMode);
      globalEnv.define('ans', value);
      const formatted = CalcEngine.formatValue(value);
      resultBox.textContent = formatted;
      resultBox.classList.remove('result-error');
      updateBaseView(value);
      if (source.trim()) addHistoryEntry(source.trim(), formatted);
    } catch (error) {
      resultBox.textContent = error.message || String(error);
      resultBox.classList.add('result-error');
      baseView.textContent = '';
    }
  }

  function addHistoryEntry(expr, result) {
    if (history[0] && history[0].expr === expr && history[0].result === result) return;
    history.unshift({ expr, result });
    history = history.slice(0, 50);
    persistHistory();
    renderHistory();
  }

  function renderHistory() {
    historyList.innerHTML = '';
    if (!history.length) {
      historyList.innerHTML = '<li class="history-empty">No calculations yet.</li>';
      return;
    }
    history.forEach((entry) => {
      const li = document.createElement('li');
      li.innerHTML = `<span class="history-expr"></span><span class="history-result"></span>`;
      li.querySelector('.history-expr').textContent = entry.expr;
      li.querySelector('.history-result').textContent = `= ${entry.result}`;
      li.addEventListener('click', () => {
        expressionInput.value = entry.expr;
        expressionInput.focus();
        evaluateCurrent();
      });
      historyList.appendChild(li);
    });
  }

  // ------------------------------------------------------------------
  // Angle mode / 2nd toggle / memory
  // ------------------------------------------------------------------

  function setAngleMode(mode) {
    angleMode = mode;
    localStorage.setItem(STORAGE_KEYS.angleMode, mode);
    angleModeGroup.querySelectorAll('button').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.angle === mode);
    });
  }

  function updateMemoryDisplay() {
    memoryValueEl.textContent = CalcEngine.formatNumber(memoryValue);
    globalEnv.define('M', memoryValue);
  }

  function handleMemoryAction(action) {
    const current = parseFloat(resultBox.textContent);
    switch (action) {
      case 'MC': memoryValue = 0; break;
      case 'MR': insertAtCursor('M'); break;
      case 'M+': if (Number.isFinite(current)) memoryValue += current; break;
      case 'M-': if (Number.isFinite(current)) memoryValue -= current; break;
      case 'MS': if (Number.isFinite(current)) memoryValue = current; break;
      default: break;
    }
    persistMemory();
    updateMemoryDisplay();
  }

  // ------------------------------------------------------------------
  // Graph
  // ------------------------------------------------------------------

  const graph = new CalcGraph.GraphView(graphSvg, {
    env: globalEnv,
    functions: globalFunctions,
    getAngleMode: () => angleMode,
    onHover: (x, readings) => {
      if (x === null) {
        graphReadout.textContent = 'Hover the graph to read coordinates. Scroll to zoom, drag to pan.';
        return;
      }
      const parts = readings.map((r) => `${r.expr} = ${typeof r.y === 'number' ? CalcEngine.formatNumber(r.y) : 'undefined'}`);
      graphReadout.textContent = `x = ${CalcEngine.formatNumber(x)}  |  ${parts.join('   ')}`;
    },
  });

  function renderGraphFromInputs() {
    const xMin = Number(xMinInput.value);
    const xMax = Number(xMaxInput.value);
    graph.plot(graphExpression.value, xMin, xMax);
    syncRangeInputs();
  }

  function syncRangeInputs() {
    xMinInput.value = CalcEngine.formatNumber(graph.xMin);
    xMaxInput.value = CalcEngine.formatNumber(graph.xMax);
  }

  // ------------------------------------------------------------------
  // Script runner
  // ------------------------------------------------------------------

  function runProgram() {
    const script = programInput.value;
    if (!script.trim()) {
      programOutput.textContent = 'Enter a script to run.';
      programOutput.classList.remove('output-error');
      return;
    }

    const result = CalcEngine.runProgram(script, globalEnv, globalFunctions, angleMode);
    const lines = result.output.slice();
    if (result.error) lines.push(`Error: ${result.error}`);
    programOutput.textContent = lines.join('\n') || 'Script ran with no output.';
    programOutput.classList.toggle('output-error', Boolean(result.error));

    const plotEffects = result.effects.filter((e) => e.type === 'plot');
    if (plotEffects.length) {
      const last = plotEffects[plotEffects.length - 1];
      const exprText = plotEffects.map((e) => e.expr).join(', ');
      graphExpression.value = exprText;
      const xMin = Number.isFinite(last.xMin) ? last.xMin : graph.xMin;
      const xMax = Number.isFinite(last.xMax) ? last.xMax : graph.xMax;
      graph.plot(exprText, xMin, xMax);
      syncRangeInputs();
    }
  }

  function resetEnvironment() {
    globalEnv = new CalcEngine.Environment();
    globalFunctions = new Map();
    globalEnv.define('ans', 0);
    globalEnv.define('M', memoryValue);
    graph.env = globalEnv;
    graph.functions = globalFunctions;
    programOutput.textContent = 'Variables and functions have been reset.';
    programOutput.classList.remove('output-error');
  }

  // ------------------------------------------------------------------
  // Event wiring
  // ------------------------------------------------------------------

  function attachEvents() {
    expressionInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') { event.preventDefault(); evaluateCurrent(); }
      if (event.key === 'Escape') clearExpression();
    });

    document.querySelectorAll('[data-action]').forEach((button) => {
      button.addEventListener('click', () => {
        const action = button.getAttribute('data-action');
        if (action === 'clear') clearExpression();
        if (action === 'backspace') {
          const pos = expressionInput.selectionStart ?? expressionInput.value.length;
          if (pos > 0) {
            expressionInput.value = expressionInput.value.slice(0, pos - 1) + expressionInput.value.slice(pos);
            expressionInput.focus();
            expressionInput.setSelectionRange(pos - 1, pos - 1);
          }
        }
        if (action === 'ans') insertAtCursor('ans');
        if (action === 'evaluate') evaluateCurrent();
      });
    });

    secondToggle.addEventListener('click', () => {
      secondActive = !secondActive;
      secondToggle.setAttribute('aria-pressed', String(secondActive));
      secondToggle.classList.toggle('active', secondActive);
      createKeypad();
    });

    angleModeGroup.querySelectorAll('button').forEach((btn) => {
      btn.addEventListener('click', () => setAngleMode(btn.dataset.angle));
    });

    document.querySelectorAll('[data-mem]').forEach((btn) => {
      btn.addEventListener('click', () => handleMemoryAction(btn.dataset.mem));
    });

    clearHistoryBtn.addEventListener('click', () => {
      history = [];
      persistHistory();
      renderHistory();
    });

    graphButton.addEventListener('click', renderGraphFromInputs);
    // Zoom/pan (buttons, wheel, drag) only change the live view; the x-range
    // fields keep showing the range from the last explicit Plot, so Reset
    // has something stable to restore to.
    zoomInBtn.addEventListener('click', () => graph.zoom(0.8));
    zoomOutBtn.addEventListener('click', () => graph.zoom(1.25));
    resetZoomBtn.addEventListener('click', () => {
      graph.resetDomain(Number(xMinInput.value) || -10, Number(xMaxInput.value) || 10);
    });
    graphExpression.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') { event.preventDefault(); renderGraphFromInputs(); }
    });

    runProgramButton.addEventListener('click', runProgram);
    clearProgramButton.addEventListener('click', () => {
      programInput.value = '';
      programOutput.textContent = 'Output will appear here.';
      programOutput.classList.remove('output-error');
      localStorage.removeItem(STORAGE_KEYS.program);
    });
    resetEnvButton.addEventListener('click', resetEnvironment);

    programInput.addEventListener('input', () => {
      localStorage.setItem(STORAGE_KEYS.program, programInput.value);
    });
  }

  function restorePersistedProgram() {
    const stored = localStorage.getItem(STORAGE_KEYS.program);
    if (stored !== null) programInput.value = stored;
  }

  setAngleMode(angleMode);
  updateMemoryDisplay();
  createKeypad();
  attachEvents();
  restorePersistedProgram();
  renderHistory();
  evaluateCurrent();
  renderGraphFromInputs();
})();
