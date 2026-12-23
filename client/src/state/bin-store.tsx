import { NumericEditContext, type NumericEditSession } from "@/components/ui/numeric-edit-context";
import { useExperimentalFeatures } from "./experimental-features";
import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useCallback,
  type Dispatch,
  type ReactNode,
} from "react";
import {
  binReducer,
  INITIAL_BIN_STATE,
  type BinAction,
  type BinState,
} from "./bin-reducer";

export * from "./bin-reducer";

export interface BinStore extends BinState {
  adjustFixedPocketDepths: boolean;
  dispatch: Dispatch<BinAction>;
  canUndo: boolean;
  canRedo: boolean;
}

const BinContext = createContext<BinStore | null>(null);

export function BinProvider({ children }: { children: ReactNode }): JSX.Element {
  const { enabled } = useExperimentalFeatures();
  const [state, rawDispatch] = useReducer(binReducer, INITIAL_BIN_STATE, (initial): BinState => {
    try { return { ...initial, experimentalEditing: enabled, viewMode: sessionStorage.getItem("pocketry:bin-view") === "2d" ? "2d" : "3d" }; }
    catch { return { ...initial, experimentalEditing: enabled }; }
  });
  const owner = useRef<string | null>(null);
  const scope = useRef<string | null>(null);
  const counter = useRef(0);
  const dispatch = useCallback<Dispatch<BinAction>>(action => {
    if (scope.current) rawDispatch({ ...action, fieldEditToken: scope.current,
      ...(["PATCH_SPEC", "UPDATE_CUTOUT", "UPDATE_FINGER_HOLE", "UPDATE_OBJECTS"].includes(action.type) ? { transient: true } : {}) } as BinAction);
    else { owner.current = null; rawDispatch(action); }
  }, []);
  useEffect(() => {
    owner.current = null;
    rawDispatch({ type: "SET_EDITING_CAPABILITY", enabled });
  }, [enabled]);
  const numericEdits = useMemo(() => ({ begin: (fieldOwner: string): NumericEditSession => {
    const token = `${fieldOwner}:${++counter.current}`;
    owner.current = token;
    rawDispatch({ type: "BEGIN_FIELD_EDIT", owner: fieldOwner, token });
    const run = (update?: () => void) => {
      scope.current = token;
      try { update?.(); } finally { scope.current = null; }
    };
    return {
      isCurrent: () => owner.current === token,
      preview: (valid, update) => {
        if (owner.current !== token) return;
        rawDispatch({ type: "FIELD_VALIDITY", valid, fieldEditToken: token });
        run(update);
      },
      commit: update => {
        if (owner.current !== token) return;
        run(update);
        rawDispatch({ type: "FINISH_FIELD_EDIT", fieldEditToken: token });
        owner.current = null;
      },
      cancel: restore => {
        if (owner.current !== token) return;
        run(restore);
        rawDispatch({ type: "FINISH_FIELD_EDIT", cancel: true, fieldEditToken: token });
        owner.current = null;
      },
    };
  } }), []);
  useEffect(() => { try { sessionStorage.setItem("pocketry:bin-view", state.viewMode); } catch { /* View preference is optional. */ } }, [state.viewMode]);
  const value = useMemo<BinStore>(
    () => ({
      ...state,
      adjustFixedPocketDepths: state.spec.adjustFixedPocketDepths,
      dispatch,
      canUndo: state.history.index > 0,
      canRedo: state.history.index < state.history.stack.length - 1,
    }),
    [state, dispatch],
  );
  return <BinContext.Provider value={value}><NumericEditContext.Provider value={numericEdits}>{children}</NumericEditContext.Provider></BinContext.Provider>;
}


export function useBin(): BinStore {
  const store = useContext(BinContext);
  if (!store) throw new Error("useBin must be used inside BinProvider");
  return store;
}
