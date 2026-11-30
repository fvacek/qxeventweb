import "virtual:uno.css"
import "./index.css"

import { App } from "./App"

import { Route, Router } from "@solidjs/router"
import { render } from "solid-js/web"
import { lazy } from "solid-js"

declare global {
    interface Navigator {
        connection?: {
            // Currently this feature is only available Chrome/Opera/Edge
            // https://developer.mozilla.org/en-US/docs/Web/HTTP/Headers/Save-Data
            saveData?: boolean
        }
    }
}

const Events = lazy(() => import("./routes/Events"))
const Event = lazy(() => import("./routes/OpenedEvent"))
const NotFound = lazy(() => import("./routes/NotFound"))

const app = document.getElementById("app")
if (app) {
    render(
        () => (
            <Router root={App}>
                <Route path="/" component={Events} />
                <Route path="/events" component={Events} />
                <Route path="/event/:id" component={(props) => <Event event_id_str={props.params.id!} />} />
                <Route path="*" component={NotFound} />
            </Router>
        ),
        app,
    )
}
