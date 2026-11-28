/** Programs shared by the VM tests (unit and on the emulated chip). */
import { block, forever, n, program, wait, workspace } from '../src/build.js';

/** A learner's own block that calls itself: factorial(n) = n × factorial(n − 1), 1 when n ≤ 1. */
export const factorialWorkspace = () => {
  const vn = () => block('variables_get', { fields: { VAR: { id: 'n' } } });
  const call = (arg: ReturnType<typeof block>) => block('procedures_callreturn', { extraState: { name: 'factorial', params: ['n'] }, inputs: { ARG0: arg } });
  return workspace(
    [
      program(
        block('controls_for', {
          fields: { VAR: { id: 'i' } },
          inputs: { FROM: n(1), TO: n(5), BY: n(1) },
          do: { DO: [block('serial_print', { fields: { MODE: 'println' }, inputs: { VALUE: call(block('variables_get', { fields: { VAR: { id: 'i' } } })) } })] },
        }),
        forever(wait(1)),
      ),
      block('procedures_defreturn', {
        fields: { NAME: 'factorial' },
        extraState: { params: [{ name: 'n', id: 'n' }] },
        do: { STACK: [block('procedures_ifreturn', { extraState: { hasReturnValue: true }, inputs: { CONDITION: block('logic_compare', { fields: { OP: 'LTE' }, inputs: { A: vn(), B: n(1) } }), VALUE: n(1) } })] },
        inputs: { RETURN: block('math_arithmetic', { fields: { OP: 'MULTIPLY' }, inputs: { A: vn(), B: call(block('math_arithmetic', { fields: { OP: 'MINUS' }, inputs: { A: vn(), B: n(1) } })) } }) },
      }),
    ],
    [
      { id: 'n', name: 'n' },
      { id: 'i', name: 'i' },
    ],
  );
};
