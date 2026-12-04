// One gh over two fake projects, for a test of a script that moves items between projects.
// Build each fake with a different `tag` (fakeProject({ tag: 'F' })), so that their project, field and item ids differ.
// A read by project number goes to `from` (number 1) or `to` (any other number); a call that carries a project id,
// a field id or an item id goes to the fake that owns it.

/** @returns {{graphql: Function, calls: object[], writes: () => object[]}} */
export function twoProjects(from, to) {
  const owner = (vars) => {
    if (vars.projectId !== undefined) return vars.projectId === from.state.projectId ? from : to;
    if (vars.fieldId !== undefined) return vars.fieldId === from.state.single?.id ? from : to;
    if (vars.id !== undefined) return from.state.items.some((it) => it.id === vars.id) ? from : to;
    return vars.number === 1 ? from : to;
  };
  return {
    get calls() {
      return [...from.gh.calls, ...to.gh.calls];
    },
    writes: () => [...from.gh.writes(), ...to.gh.writes()],
    graphql: (query, vars = {}, opts) => owner(vars).gh.graphql(query, vars, opts),
  };
}
