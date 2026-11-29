using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// X's published pay-per-use rates, in thousandths of a dollar.
/// </summary>
[Serializable]
public record RateCardXRates : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// X's rate for sending a direct message, in thousandths of a dollar.
    /// </summary>
    [JsonPropertyName("dmCreate")]
    public required int DmCreate { get; set; }

    /// <summary>
    /// X's rate for reading a direct message event, in thousandths of a dollar.
    /// </summary>
    [JsonPropertyName("dmEventRead")]
    public required int DmEventRead { get; set; }

    /// <summary>
    /// X's rate for reading the account's own data, in thousandths of a dollar.
    /// </summary>
    [JsonPropertyName("ownedRead")]
    public required int OwnedRead { get; set; }

    /// <summary>
    /// X's rate for creating a post, in thousandths of a dollar.
    /// </summary>
    [JsonPropertyName("postCreate")]
    public required int PostCreate { get; set; }

    /// <summary>
    /// X's rate for creating a post with a link, in thousandths of a dollar.
    /// </summary>
    [JsonPropertyName("postCreateWithUrl")]
    public required int PostCreateWithUrl { get; set; }

    /// <summary>
    /// X's rate for reading a post, in thousandths of a dollar.
    /// </summary>
    [JsonPropertyName("postRead")]
    public required int PostRead { get; set; }

    /// <summary>
    /// X's rate for reading a user, in thousandths of a dollar.
    /// </summary>
    [JsonPropertyName("userRead")]
    public required int UserRead { get; set; }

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
