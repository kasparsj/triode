const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const RENDER_OPTION_KEYS = new Set([
    'to',
    'output',
    'target',
    'renderTarget',
    'fx',
    'layers',
    'autoClear',
]);

const isRenderOptionsObject = (value) => {
    // Outputs can own fields (such as layers) that also name render options.
    if (!isObject(value) || typeof value._set === 'function') {
        return false;
    }
    return Object.keys(value).some((key) => RENDER_OPTION_KEYS.has(key));
};

const normalizeRenderArgs = (_output, options = {}) => {
    if (!isRenderOptionsObject(_output)) {
        return {
            output: _output,
            options: options || {},
        };
    }
    const {
        to,
        output,
        target,
        renderTarget,
        ...rest
    } = _output;
    const mergedOptions = Object.assign({}, rest, options || {});
    if (renderTarget !== undefined && mergedOptions.renderTarget === undefined) {
        mergedOptions.renderTarget = renderTarget;
    }
    if (target !== undefined && mergedOptions.renderTarget === undefined) {
        mergedOptions.renderTarget = target;
    }
    return {
        output: to !== undefined ? to : output,
        options: mergedOptions,
    };
};

const getRuntimeFromSource = (source) => {
    if (
        source &&
        source.synth &&
        typeof source.synth._getRuntime === 'function'
    ) {
        return source.synth._getRuntime();
    }
    return null;
};

const summarizeCompileError = (error, chainLabel = '') => {
    const message = error && error.message ? error.message : String(error);
    const lines = String(message)
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean);
    const details = lines.slice(0, 2).join(' | ');
    const chain = chainLabel ? ` in chain "${chainLabel}"` : '';
    return `out() compile failed${chain}: ${details || message}`;
};

const autoClearMixin = {
    autoClear(amount = 1.0, color = 0, options = {}) {
        this._autoClear = {
            amount,
            color,
            ...options,
        };
        return this;
    },

    clear(amount = 1.0, color = 0, options = {}) {
        return this.autoClear(amount, color, options);
    },
};

const sourceMixin = {

    init(options) {
        this.defaultOutput = options.defaultOutput;
        this.output = null;
        this._fx = null;
        this._viewport = {};
    },

    out(_output, options = {}) {
        const normalized = normalizeRenderArgs(_output, options);
        const output = normalized.output || this.defaultOutput
        this.output = output
        const glsl = this.compile()
        try {
            output._set(glsl, normalized.options)
        } catch (error) {
            const chainLabel = Array.isArray(this.transforms)
                ? this.transforms.map((transform) => transform.name).join(' -> ')
                : '';
            const summary = summarizeCompileError(error, chainLabel);
            const runtime = getRuntimeFromSource(this);
            if (runtime && typeof runtime._handleRuntimeError === 'function') {
                runtime._handleRuntimeError(new Error(summary), 'compile');
            } else {
                console.warn(`[triode:compile] ${summary}`);
            }
        }
        return this
    },

    _prepareOutput(_output, options) {
        const normalized = normalizeRenderArgs(_output, options);
        const output = normalized.output || this.defaultOutput;
        this.output = output;
        return { output, graph: output._preparePasses(this.compile(), normalized.options) };
    },

    render(_output, options = {}) {
        return this.out(_output, options);
    },

    tex(_output, options = {}) {
        const normalized = normalizeRenderArgs(_output, options);
        if (!this.output) {
            this.out(normalized.output, normalized.options);
        }
        return this.output.renderTexture(normalized.options);
    },

    texture(_output, options = {}) {
        return this.tex(_output, options);
    },

    compile(options = {}) {
        this.passes = []
        this.passes.push(this.createPass(this.createShaderInfo(), options))
        return this.passes
    },

    createShaderInfo() {
        throw "abstract SourceProto._createPass called";
    },

    createPass(shaderInfo, options = {}) {
        throw "abstract SourceProto._createPass called";
    },

    fx(options) {
        this._fx = options;
        return this;
    },

    viewport(x, y, w, h) {
        this._viewport = {x, y, w, h};
        return this;
    }

};

export { autoClearMixin, sourceMixin }
