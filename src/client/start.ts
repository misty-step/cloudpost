import "./styles/tokens.css";
import "./styles/identity.css";
import "./styles/feedback.css";
import "./styles/app.css";

// The HTML loading state can paint independently of React and the route code.
// Fetch the renderer and app in parallel, with no map dependencies here.
Promise.all([import("react-dom/client"), import("./main")])
  .then(([{ createRoot }, { mount }]) => mount(createRoot))
  .catch(error => {
    console.error(error);
    const status = document.querySelector("#root [role=status] p");
    if (status) status.textContent = "Couldn’t load Cloudpost. Reload to try again.";
  });
