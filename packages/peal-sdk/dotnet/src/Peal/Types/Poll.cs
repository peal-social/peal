using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// A poll the post asks its readers with its first part, whose text is the question. It goes where the platform takes one (`poll` in its capabilities: X, Mastodon, Threads); scheduling refuses it anywhere else (`pollNotSupported`), and past each of the platform's bounds. A draft may hold it unfinished.
/// </summary>
[Serializable]
public record Poll : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The choices, in order, 4 at most, each 200 characters at most. Each platform's own bounds are checked when the post is scheduled.
    /// </summary>
    [JsonPropertyName("choices")]
    public IEnumerable<string> Choices { get; set; } = new List<string>();

    /// <summary>
    /// How many minutes the poll stays open, from 1 to 43829.
    /// </summary>
    [JsonPropertyName("durationMinutes")]
    public required int DurationMinutes { get; set; }

    /// <summary>
    /// Whether a reader may pick several choices. Left out, false.
    /// </summary>
    [JsonPropertyName("multipleChoice")]
    public bool? MultipleChoice { get; set; }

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
