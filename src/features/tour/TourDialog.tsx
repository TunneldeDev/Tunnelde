import { ArrowLeft, ArrowRight, BookOpen, Check, List, MapPin, Undo2 } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/form/Button";
import { Dialog } from "@/components/ui/overlay/Dialog";
import { pathLabel, steps, type Lesson, type StepId } from "./catalog";
import { primaryControl, tourTabStops } from "./controls";
import { createTourNavigation } from "./navigation";
import { closeTour, useTour } from "./state";
import { sameSpotlight, type Spotlight } from "./spotlight";
import { TourContents } from "./TourContents";
import { useSpotlight } from "./useSpotlight";
import "./tour.css";

interface ActiveStep {
  step: Lesson;
  tabId?: string;
}

function TourSpotlight({ light }: { light: Spotlight }) {
  // Let the browser deliver real input through the opening. Keep the decorative
  // padding and the entire dimmed area covered, including during a drag.
  const { left, top, width, height } = light.ring;
  const x2 = left + width;
  const y2 = top + height;
  const clipPath = `polygon(evenodd, 0 0, 100% 0, 100% 100%, 0 100%, 0 0,
    ${left}px ${top}px, ${x2}px ${top}px, ${x2}px ${y2}px, ${left}px ${y2}px, ${left}px ${top}px)`;
  return (
    <>
      <div
        className="tour-mask"
        aria-hidden="true"
        style={{ clipPath }}
        onMouseDown={(event) => event.preventDefault()}
      />
      <div
        className="tour-spotlight"
        aria-hidden="true"
        data-on-right={left >= 290 || undefined}
        style={light.ring}
      />
    </>
  );
}

function entryHint(step: Lesson, light: Spotlight | null) {
  const pointTo = (
    hint:
      | "tour.needsForward"
      | "tour.needsHost"
      | "tour.needsSession"
      | "tour.fallback"
      | "tour.noTarget",
    id?: StepId,
  ) => ({ hint, prerequisite: id && steps.find((item) => item.id === id) });
  if (light && !light.fallback) return;
  const target = light?.target;
  if (step.prerequisite === "forward") {
    if (target?.matches('[data-tour="add-forward"], .forward-editor'))
      return pointTo("tour.fallback", "local");
    return pointTo("tour.needsForward", "forwardHost");
  }
  if (target?.matches('[data-tour="files"], .sftp-pane__path'))
    return pointTo("tour.fallback", "browse");
  const host = target?.matches('[data-tour="ssh-host"]');
  if (step.prerequisite === "host" && !host) return pointTo("tour.needsHost", "sshAddress");
  if (step.prerequisite === "session")
    return pointTo("tour.needsSession", host ? "shell" : "sshAddress");
  return pointTo(light ? "tour.fallback" : "tour.noTarget");
}

function Instruction({
  step,
  tabId,
  light,
  onChange,
  onReturn,
  onJump,
}: ActiveStep & {
  light: Spotlight | null;
  onChange: (value: Spotlight | null) => void;
  onReturn: () => void;
  onJump: (lesson: Lesson) => void;
}) {
  const { t } = useTranslation();
  const root = useRef<HTMLDivElement>(null);
  const chapter = step.chapter;
  const help = entryHint(step, light);
  const prerequisite = help?.prerequisite;
  useSpotlight({ step, tabId, root, onChange });
  useLayoutEffect(() => {
    const panel = root.current?.closest(".td-dialog");
    if (!panel) return;
    const body = panel.querySelector(".td-dialog__body");
    if (body) body.scrollTop = 0;
    const next = panel.querySelector<HTMLElement>(".td-btn--primary");
    next?.focus({ preventScroll: true });
  }, [step]);
  useLayoutEffect(() => {
    const panel = root.current?.closest(".td-dialog");
    if (!panel) return;
    // Lazy page controls can auto-focus after the dialog has already mounted.
    const recover = (event: FocusEvent) => {
      if (
        !(event.target instanceof Element) ||
        panel.contains(event.target) ||
        light?.target.contains(event.target) ||
        event.target.closest('[role="dialog"], [role="menu"], .td-select__popup')
      )
        return;
      if (
        event.target.closest(".app") &&
        panel === Array.from(document.querySelectorAll(".td-dialog")).at(-1)
      )
        panel.querySelector<HTMLElement>(".td-btn--primary")?.focus({ preventScroll: true });
    };
    document.addEventListener("focusin", recover);
    return () => document.removeEventListener("focusin", recover);
  }, [light?.target]);
  return (
    <div className="tour-instruction" ref={root}>
      <div className="tour-instruction__progress">
        <span className="tour-count">
          {t("tour.progress", { current: step.index + 1, total: chapter.steps.length })}
        </span>
        <Button size="sm" variant="ghost" leading={<Undo2 size={13} />} onClick={onReturn}>
          {t("tour.returnToPage")}
        </Button>
        <div className="tour-track" aria-hidden="true">
          {chapter.steps.map((item, index) => (
            <span key={item.id} className={index <= step.index ? "is-reached" : undefined} />
          ))}
        </div>
      </div>
      <div aria-live="polite" aria-atomic="true">
        <h3>{t(`tour.steps.${step.id}.title`)}</h3>
        <div className="tour-path">
          <MapPin size={13} aria-hidden="true" />
          <span>{pathLabel(step, t)}</span>
        </div>
        <p>{t(`tour.steps.${step.id}.body`)}</p>
      </div>
      {help && <p className="tour-instruction__hint">{t(help.hint)}</p>}
      {prerequisite && (
        <Button
          size="sm"
          variant="ghost"
          leading={<BookOpen size={13} />}
          onClick={() => onJump(prerequisite)}
        >
          {t(`tour.steps.${prerequisite.id}.title`)}
        </Button>
      )}
    </div>
  );
}

export default function TourDialog() {
  const { t } = useTranslation();
  const last = useTour((state) => state.last);
  const [navigation] = useState(createTourNavigation);
  const [opener] = useState(() => document.activeElement);
  const exitFocus = useRef<Element | null>(opener);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState<ActiveStep | null>(null);
  const [light, setLight] = useState<Spotlight | null>(null);
  const updateLight = useCallback((value: Spotlight | null) => {
    setLight((previous) => (sameSpotlight(previous, value) ? previous : value));
  }, []);
  const step = active?.step;
  const index = step ? steps.indexOf(step) : -1;
  const next = steps[index + 1];
  const previous = steps[index - 1];

  useEffect(() => {
    // The palette and this dialog can swap in one commit. The palette restores
    // its original control in passive cleanup, after our opener was captured.
    const restored = document.activeElement;
    if (!opener?.isConnected && restored?.closest(".app")) exitFocus.current = restored;
  }, [opener]);

  useLayoutEffect(
    () => () => {
      navigation.restore();
      // A hidden opener cannot receive focus until its pane has been reactivated.
      queueMicrotask(() => {
        const target = exitFocus.current;
        if (
          document.querySelector('.security-lock, [aria-modal="true"]') ||
          !(target instanceof HTMLElement) ||
          target === document.body ||
          !target.isConnected
        )
          return;
        target.focus({ preventScroll: true });
      });
    },
    [navigation],
  );
  const show = useCallback(
    (lesson: Lesson) => {
      const tabId = navigation.show(lesson);
      useTour.setState({ last: lesson.id });
      setLight(null);
      setActive({ step: lesson, tabId });
    },
    [navigation],
  );
  const contents = () => {
    navigation.restore();
    setActive(null);
    setLight(null);
  };
  useLayoutEffect(() => {
    const target = light?.target;
    if (!target) return;
    target.addEventListener("input", navigation.edited);
    target.addEventListener("change", navigation.edited);
    return () => {
      target.removeEventListener("input", navigation.edited);
      target.removeEventListener("change", navigation.edited);
    };
  }, [light?.target, navigation]);
  const exit = () => {
    if (light && step?.destination) {
      const controls = tourTabStops(light);
      const preferred = primaryControl(light.target);
      exitFocus.current =
        controls.find((node) => node === document.activeElement) ??
        controls.find((node) => node === preferred) ??
        controls[0] ??
        null;
    }
    navigation.keep();
    closeTour();
  };
  const finish = () => {
    useTour.setState({ last: null });
    exit();
  };
  const returnToPage = () => {
    navigation.returnToPage();
    closeTour();
  };

  useEffect(() => {
    if (!step) return;
    const navigate = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        event.keyCode === 229 ||
        event.ctrlKey ||
        event.altKey ||
        event.metaKey ||
        event.shiftKey ||
        !(event.target instanceof Element) ||
        !event.target.closest(".tour-step")
      )
        return;
      const target =
        event.key === "ArrowLeft" ? previous : event.key === "ArrowRight" ? next : null;
      if (!target) return;
      event.preventDefault();
      if (!event.repeat) show(target);
    };
    window.addEventListener("keydown", navigate);
    return () => window.removeEventListener("keydown", navigate);
  }, [step, next, previous, show]);

  return (
    <Dialog
      open
      title={step ? t(`tour.chapters.${step.chapter.id}`) : t("tour.title")}
      width={step ? 358 : 736}
      className={step ? "tour-step" : "tour-directory"}
      backdropClassName="tour-overlay"
      closeLabel={step ? t("tour.exit") : t("common.close")}
      onClose={exit}
      dismissOnBackdrop={false}
      additionalTabStops={light ? () => tourTabStops(light) : undefined}
      backdrop={light && <TourSpotlight light={light} />}
      style={light ? { position: "fixed", ...light.card } : undefined}
      footer={
        step && (
          <>
            <Button variant="ghost" size="sm" leading={<List size={14} />} onClick={contents}>
              {t("tour.contents")}
            </Button>
            <Button
              size="sm"
              disabled={!previous}
              onClick={() => previous && show(previous)}
              leading={<ArrowLeft size={13} />}
            >
              {t("tour.back")}
            </Button>
            <Button
              size="sm"
              variant="primary"
              onClick={() => (next ? show(next) : finish())}
              trailing={next ? <ArrowRight size={13} /> : <Check size={13} />}
            >
              {t(
                !next
                  ? "tour.finish"
                  : next.chapter === step.chapter
                    ? "tour.next"
                    : "tour.nextChapter",
              )}
            </Button>
          </>
        )
      }
    >
      {active ? (
        <Instruction
          {...active}
          light={light}
          onChange={updateLight}
          onReturn={returnToPage}
          onJump={show}
        />
      ) : (
        <TourContents
          resume={steps.find((item) => item.id === last)}
          query={query}
          onSearch={setQuery}
          onStart={show}
        />
      )}
    </Dialog>
  );
}
