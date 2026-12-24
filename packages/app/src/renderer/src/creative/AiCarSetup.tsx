import { useState } from 'react';
import { AI_CAR_TASKS, type AiCarTask } from '@tariro-studio/extensions';
import type { BoardDefinition, ImageModel } from '@tariro-studio/core';
import { Bot, Camera, CircleCheck, CircleAlert, Plus, Usb, X } from '../ui/icons';
import { useCamera } from '../ai/camera';
import { phoneLink, usePhoneLink } from '../ai/phoneLink';
import { useVision } from '../vision/engine';

interface Props {
  board: BoardDefinition;
  port: string;
  /** The project's image model (the TensorFlow car learns with it). */
  ai?: ImageModel | undefined;
  onAdd(task: AiCarTask): void;
  onOpenAi?: (() => void) | undefined;
  onOpenVision?: (() => void) | undefined;
  onClose(): void;
}

/** One step of the checklist: a tick when it is ready, what to do when it is not. */
function Step({ n, title, ok, children }: { n: number; title: string; ok: boolean; children: React.ReactNode }) {
  return (
    <li className={`car-step${ok ? ' ok' : ''}`} data-testid={`car-step-${n}`} data-ok={ok}>
      <span className="car-step-mark" aria-hidden="true">
        {ok ? <CircleCheck className="icon" /> : <span className="car-step-n">{n}</span>}
      </span>
      <div className="car-step-body">
        <h3>{title}</h3>
        {children}
      </div>
    </li>
  );
}

/**
 * The AI robot car, set up step by step on the Stage: a phone on the car is the camera, the
 * computer does the vision (OpenCV, TensorFlow or YOLO) and sends the moves to the robot over USB
 * or Bluetooth. Each step says whether it is ready and how to get it ready; the last one adds the
 * chosen task's script as a new "AI car" sprite.
 */
export default function AiCarSetup({ board, port, ai, onAdd, onOpenAi, onOpenVision, onClose }: Props) {
  const cam = useCamera();
  const phone = usePhoneLink();
  const vision = useVision();
  const [taskId, setTaskId] = useState<AiCarTask['id']>('racing');
  const task = AI_CAR_TASKS.find((t) => t.id === taskId)!;

  const phoneOn = phone.receiving && phone.asCamera;
  const cameraOk = phoneOn || cam.on;
  const tariro = board.id === 'tariro';
  const robotOk = tariro && !!port;
  const classes = ai?.trained?.classes ?? [];
  const taskReady = task.needs === 'image-model' ? (task.classes ?? []).every((c) => classes.includes(c)) : task.needs === 'yolo' ? vision.detector.status === 'ready' : true;

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <section className="modal ai-helper car-setup" role="dialog" aria-label="AI robot car" data-testid="car-setup">
        <header className="ai-helper-head">
          <h2>
            <Bot className="icon" aria-hidden="true" />
            AI robot car
          </h2>
          <button type="button" className="btn ghost icon-only small" onClick={onClose} aria-label="Close" data-testid="car-setup-close">
            <X className="icon sm" />
          </button>
        </header>
        <div className="ai-helper-body">
          <p>The phone on the car is its eyes. This computer looks at each picture, decides, and tells the robot how to move.</p>
          <ol className="car-steps">
            <Step n={1} title="Camera" ok={cameraOk}>
              {phoneOn ? (
                <p data-testid="car-camera-state">Phone camera linked · {phone.fps} pictures a second</p>
              ) : (
                <p data-testid="car-camera-state">
                  {cam.on ? 'Using this computer’s camera. For a car, fix a phone on it facing forward and link it.' : 'Fix a phone on the car, facing forward, and link it to this computer (same Wi-Fi or hotspot).'}
                </p>
              )}
              {!phoneOn && (
                <button type="button" className="btn small" onClick={() => phoneLink.show(true)} data-testid="car-link-phone">
                  <Camera className="icon sm" aria-hidden="true" />
                  Link a phone camera
                </button>
              )}
            </Step>
            <Step n={2} title="Robot" ok={robotOk}>
              <p data-testid="car-robot-state">
                {!tariro
                  ? `The AI car drives the Tariro board’s motors. Choose the Tariro board (the board button above); this project uses ${board.name}.`
                  : port
                    ? `Tariro board on ${port}. It connects when the green flag is clicked.`
                    : 'Choose the robot’s port with Connect: its USB cable, or the Bluetooth module’s port once it is paired.'}
              </p>
              {tariro && !port && (
                <p className="car-hint">
                  <Usb className="icon sm" aria-hidden="true" /> If the board has no live firmware yet (or an older one, when the car reads its sensors), the Stage offers to install the Tariro live firmware.
                </p>
              )}
            </Step>
            <Step n={3} title="Task" ok={taskReady}>
              <div className="car-tasks" role="radiogroup" aria-label="Task">
                {AI_CAR_TASKS.map((t) => (
                  <label key={t.id} className={`car-task${t.id === taskId ? ' on' : ''}`} data-testid={`car-task-${t.id}`}>
                    <input type="radio" name="car-task" value={t.id} checked={t.id === taskId} onChange={() => setTaskId(t.id)} />
                    <span>
                      <b>{t.title}</b>
                      <small>{t.summary}</small>
                    </span>
                  </label>
                ))}
              </div>
              {task.needs === 'image-model' && !taskReady && (
                <p className="car-hint" data-testid="car-task-needs">
                  <CircleAlert className="icon sm" aria-hidden="true" />
                  <span>
                    Teach the image model three classes, <b>Straight</b>, <b>Left</b> and <b>Right</b>: drive the car by hand and record pictures from its camera for each.{' '}
                    {onOpenAi && (
                      <button type="button" className="link" onClick={onOpenAi}>
                        Open the image model
                      </button>
                    )}
                  </span>
                </p>
              )}
              {task.needs === 'yolo' && !taskReady && (
                <p className="car-hint" data-testid="car-task-needs">
                  <CircleAlert className="icon sm" aria-hidden="true" />
                  <span>
                    Open a YOLO model in Tariro Vision → Model (a COCO model knows bottles; your own can know anything).{' '}
                    {onOpenVision && (
                      <button type="button" className="link" onClick={onOpenVision}>
                        Open Tariro Vision
                      </button>
                    )}
                  </span>
                </p>
              )}
            </Step>
          </ol>
          <div className="ai-helper-actions">
            <span className="car-ready" data-testid="car-ready">
              {cameraOk && robotOk && taskReady ? 'Ready: add the car, then click the green flag.' : 'You can add the car now and finish the other steps before the green flag.'}
            </span>
            <button type="button" className="btn primary small" onClick={() => onAdd(task)} data-testid="car-add">
              <Plus className="icon sm" aria-hidden="true" />
              Add the AI car
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}
