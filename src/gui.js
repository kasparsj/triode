import { loadScript } from "./lib/load-script.js";

const guis = {};
const DAT_GUI_URLS = [
    "/vendor/dat.gui.min.js",
    "vendor/dat.gui.min.js",
    "https://unpkg.com/dat.gui",
];

const createNoopController = () => ({
    onChange() { return this; },
    listen() { return this; },
    name() { return this; },
    min() { return this; },
    max() { return this; },
    step() { return this; },
    updateDisplay() { return this; },
});

const createNoopFolder = () => ({
    add() { return createNoopController(); },
    addColor() { return createNoopController(); },
    addFolder() { return createNoopFolder(); },
    open() { return this; },
    close() { return this; },
});

const createFallbackDatApi = () => {
    class FallbackGUI {
        constructor() {
            this.useLocalStorage = false;
        }

        remember() {}

        add() {
            return createNoopController();
        }

        addColor() {
            return createNoopController();
        }

        addFolder() {
            return createNoopFolder();
        }

        destroy() {}
    }

    return {
        GUI: FallbackGUI,
        controllers: {
            NumberControllerBox: {
                prototype: {
                    updateDisplay() {
                        return this;
                    },
                },
            },
        },
        dom: {
            dom: {
                isActive() {
                    return false;
                },
            },
        },
        __triodeFallback: true,
        __hydraFallback: true,
    };
};

const tryLoadDatScript = async (url) => {
    try {
        if (typeof window.loadScript === "function") {
            await window.loadScript(url);
        } else {
            await loadScript(url);
        }
        return !!window.dat;
    } catch (_error) {
        return false;
    }
};

const ensureDat = async () => {
    if (window.dat) {
        return window.dat;
    }
    for (let i = 0; i < DAT_GUI_URLS.length; i++) {
        const loaded = await tryLoadDatScript(DAT_GUI_URLS[i]);
        if (loaded) {
            return window.dat;
        }
    }
    if (!window.dat) {
        window.dat = createFallbackDatApi();
        console.warn(
            "[triode] dat.gui script unavailable; using fallback no-op GUI.",
        );
    }
    return window.dat;
}

const init = async () => {
    const datApi = await ensureDat();
    patchDat(datApi);
}

const create = async (name = "triode") => {
    if (!guis[name]) {
        const datApi = window.dat || (await ensureDat());
        patchDat(datApi);
        const gui = guis[name] || (new datApi.GUI({ name, hideable: false }));
        gui.useLocalStorage = true;
        guis[name] = gui;
    }
    return guis[name];
}

const addFolder = async (name, settings, setupFn, gui) => {
    if (!gui) {
        gui = await create();
    }
    gui.remember(settings);
    try {
        const folder = gui.addFolder(name);
        if (setupFn) {
            setupFn(folder, settings);
        }
    }
    catch (e) {
        console.log(e.message);
    }
    return settings;
}

function patchDat(datApi = window.dat) {
    if (!datApi || datApi.__triodePatched || datApi.__hydraPatched) return;
    const updateDisplay = datApi.controllers.NumberControllerBox.prototype.updateDisplay;
    datApi.controllers.NumberControllerBox.prototype.updateDisplay = function() {
        if (datApi.dom.dom.isActive(this.__input)) return this;
        return updateDisplay.call(this);
    }
    datApi.__triodePatched = true;
    datApi.__hydraPatched = true;
}

const hideSaveRow = (nameOrGui) => {
    // todo: nameOrGui
    if (document.getElementsByClassName("save-row").length) {
        document.getElementsByClassName("save-row")[0].style = 'display:none';
    }
}

export { init, create, addFolder, hideSaveRow }
