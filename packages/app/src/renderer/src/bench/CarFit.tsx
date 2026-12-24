/**
 * Fitting a motor or a wheel to the robot car from its details, as on a real kit: pick the motor, say which
 * side of the chassis it goes on, then where its wires go; pick a wheel, push it onto a motor's shaft.
 */
import { CAR_PART_NAMES, carFitted, carMotorSlots, carPartNeeds, carWheelSlots, type CarPart, type PlacedPart } from '@tariro-studio/core';
import { Check } from '../ui/icons';

interface MotorProps {
  car: PlacedPart | undefined;
  /** The side this motor is fitted on, if it is one of the car's motors. */
  side: 'A' | 'B' | undefined;
  /** The sides that have a motor already (fitting here moves that one off). */
  taken: ReadonlyArray<'A' | 'B'>;
  disabled: boolean;
  onFit(side: 'A' | 'B'): void;
  onTakeOff(): void;
}

export function CarMotorFit({ car, side, taken, disabled, onFit, onTakeOff }: MotorProps) {
  if (!car) return null;
  const slots = carMotorSlots(car.fourWheel);
  return (
    <fieldset className="bench-joint bench-carfit" data-testid="bench-carfit-motor">
      <legend>Robot car</legend>
      <p className="bench-muted">{side ? `Fitted: ${slots.find((s) => s.side === side)?.name}. Its wheel goes on its shaft.` : 'Fit this motor to the chassis: choose its side.'}</p>
      <div className="bench-carfit-slots">
        {slots.map((s) => (
          <button
            key={s.side}
            type="button"
            className={`btn small${side === s.side ? ' plain on' : ''}`}
            aria-pressed={side === s.side}
            disabled={disabled}
            onClick={() => side !== s.side && onFit(s.side)}
            data-tip={taken.includes(s.side) && side !== s.side ? 'The motor there now comes off that side' : `Screw it to the ${s.side === 'A' ? 'left' : 'right'} side plate`}
            data-testid={`bench-carfit-motor-${s.side}`}
          >
            {side === s.side && <Check className="icon sm" aria-hidden="true" />}
            {s.name}
          </button>
        ))}
      </div>
      {side && (
        <button type="button" className="btn small ghost" onClick={onTakeOff} disabled={disabled} data-testid="bench-carfit-motor-off">
          Take it off the car
        </button>
      )}
    </fieldset>
  );
}

interface WheelProps {
  car: PlacedPart | undefined;
  disabled: boolean;
  onFit(part: CarPart): void;
}

export function CarWheelFit({ car, disabled, onFit }: WheelProps) {
  if (!car) return <p className="bench-muted">Put a robot car on the bench to fit this wheel to it.</p>;
  const have = carFitted(car);
  const free = carWheelSlots(car.fourWheel).filter((w) => !have.includes(w));
  return (
    <fieldset className="bench-joint bench-carfit" data-testid="bench-carfit-wheel">
      <legend>Robot car</legend>
      <p className="bench-muted">{free.length ? 'Push it onto a motor’s shaft: choose which wheel it is.' : 'The car has all its wheels.'}</p>
      <div className="bench-carfit-slots">
        {free.map((w) => {
          const needs = carPartNeeds(w)!;
          const ready = have.includes(needs);
          return (
            <button
              key={w}
              type="button"
              className="btn small"
              disabled={disabled || !ready}
              onClick={() => onFit(w)}
              data-tip={ready ? `Push it onto the ${CAR_PART_NAMES[needs].toLowerCase()}’s shaft` : `Fit the ${CAR_PART_NAMES[needs].toLowerCase()} first`}
              data-testid={`bench-carfit-${w}`}
            >
              {CAR_PART_NAMES[w]}
            </button>
          );
        })}
      </div>
    </fieldset>
  );
}
