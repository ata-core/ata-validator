// A piece that presents a rejection (lib/core/post.js), as a page registers it
// by itself. The root already orders errors as it walks the schema. A
// second sort can move errors from referenced schemas out of Node order.
// See tests/test_root_error_order.mjs for both configurations.
import core from '../../../rejection-core.js'
import sort from '../../../rejection-order.js'
export const ordered = (piece) => ({ ...piece, web: (api) => { core._setOrder(sort.order); piece.web(api) } })
