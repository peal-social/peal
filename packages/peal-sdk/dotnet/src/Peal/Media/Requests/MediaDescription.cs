using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

[Serializable]
public record MediaDescription
{
    /// <summary>
    /// The media's id, as `media.list` answers it.
    /// </summary>
    [JsonIgnore]
    public required string MediaId { get; set; }

    /// <summary>
    /// What the file shows, for people who cannot see it: the description platforms attach to it. Trimmed, and 2,000 characters at most (AltTextTooLong). Null, or only spaces, removes it.
    /// </summary>
    [JsonPropertyName("altText")]
    public string? AltText { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
