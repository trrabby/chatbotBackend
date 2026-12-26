export interface ChatbotWidgetProps {
    /** Per-client key from WebCraft / the chatbot portal (public embed value, not a secret). */
    clientKey?: string;
    /** Chatbot API base, e.g. "https://chatbot.example.com/api". */
    apiUrl?: string;
    /** Logged-in shop user's JWT, when the shop has one (enables order tracking / cart in chat). */
    shopJwt?: string;
    /** false renders nothing. */
    show?: boolean;
    title?: string;
    greeting?: string;
    primaryColor?: string;
    accentColor?: string;
    defaultLanguage?: "bn" | "en" | string;
    onLoad?: () => void;
    onError?: (error: Error) => void;
}
export declare function ChatbotWidget(props: ChatbotWidgetProps): null;
/** Alias matching the pre-package embed component name. */
export declare const ChatbotEmbed: typeof ChatbotWidget;
export default ChatbotWidget;
