using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// How a post goes out on a Mastodon account, on every part of a thread: its status is the post's text. Scheduling needs none of them; a content warning counts in the text's limit.
/// </summary>
[Serializable]
public record MastodonOptions : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// A warning shown before the text, which is folded behind it: one line of 500 characters at most, counted in the text's limit.
    /// </summary>
    [JsonPropertyName("contentWarning")]
    public string? ContentWarning { get; set; }

    /// <summary>
    /// The language of the text: an ISO 639-1 code, two or three lower-case letters, as "fr". The account's default posting language when left out.
    /// </summary>
    [JsonPropertyName("language")]
    public string? Language { get; set; }

    /// <summary>
    /// Who may quote the post, taken only with `visibility` `public` or `unlisted`. The account's own default when left out. Servers before Mastodon 4.5 ignore it.
    /// </summary>
    [JsonPropertyName("quotePolicy")]
    public MastodonQuotePolicy? QuotePolicy { get; set; }

    /// <summary>
    /// Marks the post and its media as sensitive. The account's default when left out; a content warning marks it sensitive whatever this says.
    /// </summary>
    [JsonPropertyName("sensitive")]
    public bool? Sensitive { get; set; }

    /// <summary>
    /// Who sees the post. The account's own default when left out.
    /// </summary>
    [JsonPropertyName("visibility")]
    public MastodonVisibility? Visibility { get; set; }

    [JsonIgnore]
    public ReadOnlyAdditionalProperties AdditionalProperties { get; private set; } = new();

    void IJsonOnDeserialized.OnDeserialized() =>
        AdditionalProperties.CopyFromExtensionData(_extensionData);

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
